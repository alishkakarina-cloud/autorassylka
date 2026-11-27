// Почтовые ящики клиента: транспорт nodemailer и проверка подключения.
import dns from 'node:dns/promises';
import net from 'node:net';
import nodemailer from 'nodemailer';
import { decryptSecret } from '../secret';
import { isPrivateAddress } from '../enrich/website';
import { loadEmailAccount, saveEmailVerifyResult, type EmailAccountRow } from '../db';

export interface SmtpAccount {
  smtp_host: string;
  smtp_port: number;
  smtp_secure: boolean;
  smtp_user: string;
}

export interface MailTransport {
  verify(): Promise<unknown>;
  sendMail(msg: Record<string, unknown>): Promise<unknown>;
}

export interface EmailDeps {
  loadAccount: (id: string) => Promise<EmailAccountRow | null>;
  saveResult: (id: string, patch: Record<string, unknown>) => Promise<void>;
  createTransport: (acc: SmtpAccount, password: string, ip?: string) => MailTransport;
  resolveHost: (host: string) => Promise<string[]>;
  secretKey: string | undefined;
}

const PRIVATE_HOST = 'Недопустимый адрес сервера';

/**
 * Транспорт nodemailer. Если известен проверенный IP — подключаемся к нему (защита от DNS rebinding),
 * а имя хоста оставляем для TLS (SNI и проверка сертификата).
 */
export function createSmtpTransport(acc: SmtpAccount, password: string, ip?: string): MailTransport {
  return nodemailer.createTransport({
    host: ip ?? acc.smtp_host,
    port: acc.smtp_port,
    secure: acc.smtp_secure,
    auth: { user: acc.smtp_user, pass: password },
    tls: { servername: net.isIP(acc.smtp_host) ? undefined : acc.smtp_host },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  }) as unknown as MailTransport;
}

export function friendlyEmailError(e: unknown): string {
  const code = String((e as { code?: unknown })?.code ?? 'ERROR');
  if (code === 'EAUTH') return 'Неверный логин или пароль';
  if (['ETIMEDOUT', 'ECONNREFUSED', 'ESOCKET'].includes(code)) return 'Сервер не отвечает';
  return `Не удалось подключиться: ${code}`;
}

async function resolveHostDefault(host: string): Promise<string[]> {
  if (net.isIP(host)) return [host];
  const list = await dns.lookup(host, { all: true });
  return list.map((x) => x.address);
}

/** Адреса хоста, если он допустим; иначе null (приватный, без точки, не резолвится). */
export async function safeSmtpAddresses(host: string, resolve: EmailDeps['resolveHost']): Promise<string[] | null> {
  const h = host.trim().toLowerCase();
  if (!net.isIP(h) && !h.includes('.')) return null;
  let addrs: string[];
  try {
    addrs = await resolve(h);
  } catch {
    return null;
  }
  if (!addrs.length || addrs.some((a) => isPrivateAddress(a))) return null;
  return addrs;
}

function defaultDeps(): EmailDeps {
  return {
    loadAccount: loadEmailAccount,
    saveResult: saveEmailVerifyResult,
    createTransport: createSmtpTransport,
    resolveHost: resolveHostDefault,
    secretKey: process.env.EMAIL_SECRET_KEY,
  };
}

/** Проверка ящика: verify() + тестовое письмо самому себе. Результат пишется в email_accounts. */
export async function verifyEmailAccount(id: string, deps: EmailDeps = defaultDeps()): Promise<void> {
  const acc = await deps.loadAccount(id);
  if (!acc || acc.status !== 'verifying') return;
  const fail = (msg: string) => deps.saveResult(id, { status: 'error', last_error: msg, verified_at: null });

  const addrs = await safeSmtpAddresses(acc.smtp_host, deps.resolveHost);
  if (!addrs) return fail(PRIVATE_HOST);
  try {
    if (!deps.secretKey) throw Object.assign(new Error('no key'), { code: 'NOKEY' });
    const password = decryptSecret(acc.smtp_password_enc, deps.secretKey);
    const transport = deps.createTransport(acc, password, addrs[0]);
    await transport.verify();
    await transport.sendMail({
      from: { name: acc.from_name, address: acc.from_email },
      to: acc.from_email,
      subject: 'Авторассылка: ящик подключён',
      text: 'Это тестовое письмо: ящик успешно подключён к Авторассылке. Отвечать не нужно.',
    });
  } catch (e) {
    return fail(friendlyEmailError(e));
  }
  await deps.saveResult(id, {
    status: 'ok',
    last_error: null,
    verified_at: new Date().toISOString(),
    consecutive_errors: 0,
  });
}

// ---------- Отправка писем кампании ----------

export interface OutgoingEmail {
  to: string;
  subject: string;
  body: string;
  /** Нет токена — личный ответ: без футера и заголовков отписки. */
  unsubscribeToken?: string;
  /** Message-ID письма, на которое отвечаем. */
  inReplyTo?: string;
  references?: string[];
}

export interface SendEmailAccount extends SmtpAccount {
  from_name: string;
  from_email: string;
}

export type EmailSendResult =
  | { ok: true; id: string | null }
  | { ok: false; kind: 'disconnected' | 'recipient' | 'error'; message: string };

export function unsubscribeUrl(token: string, appUrl = process.env.PUBLIC_APP_URL ?? 'https://autorassylka.vercel.app'): string {
  return `${appUrl.replace(/\/+$/, '')}/u/${token}`;
}

/** Письмо с отпиской: ссылка в конце текста + заголовки List-Unsubscribe (one-click). Ответ клиента (без токена) — без них. */
export function buildMail(acc: SendEmailAccount, msg: OutgoingEmail, appUrl?: string): Record<string, unknown> {
  const mail: Record<string, unknown> = {
    from: { name: acc.from_name, address: acc.from_email },
    to: msg.to,
    subject: msg.subject,
    text: msg.body,
  };
  if (msg.unsubscribeToken) {
    const url = unsubscribeUrl(msg.unsubscribeToken, appUrl);
    mail.text = `${msg.body}

—
Отписаться: ${url}`;
    mail.headers = {
      'List-Unsubscribe': `<${url}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    };
  }
  if (msg.inReplyTo) {
    mail.inReplyTo = msg.inReplyTo;
    mail.references = [...(msg.references ?? []), msg.inReplyTo].filter((x, i, a) => a.indexOf(x) === i);
  }
  return mail;
}

/** Ящик настроен неверно (только явные сигналы): статус ящика error, сообщение — назад в очередь. */
const ACCOUNT_CODES = ['EAUTH', 'NOKEY', 'EPRIVATE'];
const ACCOUNT_RESPONSES = [530, 534, 535];
/** Явная ошибка адреса получателя → сообщение failed. */
const RECIPIENT_RESPONSES = [550, 553, 501];

/**
 * Ошибка SMTP → ящик (error, сообщение в очередь), получатель (failed) или временная
 * (таймаут, сеть, 4xx, 554 и прочее: сообщение в очередь, счётчик ошибок ящика +1).
 */
export function classifyEmailError(e: unknown): { kind: 'disconnected' | 'recipient' | 'error'; message: string } {
  const code = String((e as { code?: unknown })?.code ?? '');
  const rc = Number((e as { responseCode?: unknown })?.responseCode ?? 0);
  if (ACCOUNT_CODES.includes(code) || ACCOUNT_RESPONSES.includes(rc)) {
    return { kind: 'disconnected', message: code === 'EPRIVATE' ? 'Недопустимый адрес сервера' : friendlyEmailError({ code: code || 'EAUTH' }) };
  }
  if (RECIPIENT_RESPONSES.includes(rc) || (code === 'EENVELOPE' && !rc)) {
    return { kind: 'recipient', message: `Адрес не принят сервером (${rc || code})` };
  }
  const text = e instanceof Error ? e.message : String(e);
  return { kind: 'error', message: `Ошибка отправки: ${(code || String(rc) || text).slice(0, 200)}` };
}

export interface SendEmailDeps {
  createTransport: EmailDeps['createTransport'];
  resolveHost: EmailDeps['resolveHost'];
  appUrl?: string;
}

const defaultSendDeps = (): SendEmailDeps => ({ createTransport: createSmtpTransport, resolveHost: resolveHostDefault });

export async function sendEmail(
  acc: SendEmailAccount,
  password: string,
  msg: OutgoingEmail,
  deps: SendEmailDeps = defaultSendDeps(),
): Promise<EmailSendResult> {
  try {
    const addrs = await safeSmtpAddresses(acc.smtp_host, deps.resolveHost);
    if (!addrs) throw Object.assign(new Error('private'), { code: 'EPRIVATE' });
    const transport = deps.createTransport(acc, password, addrs[0]);
    const info = (await transport.sendMail(buildMail(acc, msg, deps.appUrl))) as { messageId?: string } | undefined;
    (transport as { close?: () => void }).close?.();
    return { ok: true, id: info?.messageId ?? null };
  } catch (e) {
    return { ok: false, ...classifyEmailError(e) };
  }
}
