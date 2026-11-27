// Входящая почта клиентов: чтение INBOX по IMAP, разбор писем, привязка к кампаниям, стоп-слова, недоставки.
// Письма — недоверенный ввод: хранится только текст (≤ 20 000 символов), вложения не сохраняются.
import dns from 'node:dns/promises';
import net from 'node:net';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminDb } from '../db';
import { decryptSecret } from '../secret';
import { safeSmtpAddresses } from '../send/email';
import { isStopMessage } from './stop-words';

export const MAX_BODY = 20_000;
const MAX_PER_POLL = 50;
const CURSOR_EVERY = 10;
const FIRST_SYNC = 50;
const MAX_SOURCE_BYTES = 1_000_000;
const MAILBOX_TIMEOUT_MS = 60_000;
const AUTH_BACKOFF_MS = 60 * 60_000;
const TICK_DEADLINE_MS = 4 * 60_000;

export const BOUNCE_ERROR = 'Адрес не существует';
export const REASON_EMAIL_STOP = 'Ответил «стоп» по почте';
const UNSUB_SKIP_ERROR = 'Получатель отписался';

export type MailKind = 'message' | 'auto_reply' | 'bounce';

export interface ParsedMail {
  from: string;
  subject: string;
  text: string;
  inReplyTo: string | null;
  references: string[];
  messageId: string | null;
  kind: MailKind;
  bouncedAddress: string | null;
  attachmentNames: string[];
}


/** Убирает цитату предыдущего письма: строки с «>» и всё после «… написал(а):» / «On … wrote:». */
export function stripQuote(text: string): string {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (/^(on\s.+wrote:|.+\s(написал|написала|написал\(а\)|пишет):|-{2,}\s*(original message|исходное сообщение)\s*-{2,})\s*$/i.test(t)) break;
    if (t.startsWith('>')) continue;
    out.push(line);
  }
  return out.join('\n').trim();
}

/** Грубая очистка остатков HTML (на случай, если в «тексте» остались теги). */
function stripHtml(s: string): string {
  return s
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<\/?(?:html|head|body|meta|link|title|div|span|p|br|hr|a|b|i|u|em|strong|font|center|img|table|thead|tbody|tr|td|th|ul|ol|li|h[1-6]|iframe|object|embed|form|input|button|svg)\b[^>]*>/gi, ' ')
    .replace(/[ \t]+/g, ' ');
}

function hdr(headers: Map<string, unknown>, name: string): string {
  const v = headers.get(name);
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map(String).join(' ');
  if (typeof v === 'object' && 'value' in (v as object)) return String((v as { value: unknown }).value ?? '');
  return String(v);
}

/** Тело MIME-части message/delivery-status или null, если такой части нет. */
function findDsn(raw: Buffer): string | null {
  const src = raw.toString('utf8');
  const m = src.match(
    /^Content-Type:[ \t]*message\/delivery-status[^\r\n]*\r?\n(?:[ \t]+[^\r\n]*\r?\n|[A-Za-z-]+:[^\r\n]*\r?\n)*\r?\n([\s\S]*?)(?=\r?\n--)/im,
  );
  return m ? m[1] : null;
}

export async function parseIncomingMail(raw: Buffer): Promise<ParsedMail> {
  const m = await simpleParser(raw, { skipImageLinks: true, maxHtmlLengthToParse: 500_000 });
  const from = (m.from?.value?.[0]?.address ?? '').trim().toLowerCase();
  const subject = (m.subject ?? '').trim().slice(0, 500);
  const headers = m.headers as Map<string, unknown>;

  let text = m.text ?? '';
  if (!text && typeof m.html === 'string') text = m.html;
  text = stripHtml(text)
    .replace(/\[(?:javascript|vbscript|data):[^\]]*\]/gi, '')
    .replace(/\u0000/g, '');
  text = stripQuote(text).slice(0, MAX_BODY);

  const refsRaw = m.references;
  const references = (Array.isArray(refsRaw) ? refsRaw : refsRaw ? [refsRaw] : []).map(String).slice(-20);
  const inReplyTo = m.inReplyTo ? String(m.inReplyTo) : null;

  const local = from.split('@')[0] ?? '';
  // Недоставка — только с настоящей MIME-частью message/delivery-status (иначе любой может подделать «Undelivered»).
  // mailparser вливает эту часть в текст, поэтому ищем её в исходном письме.
  const dsnText = findDsn(raw);

  let bouncedAddress: string | null = null;
  let kind: MailKind = 'message';
  if (dsnText !== null) {
    kind = 'bounce';
    const blocks = dsnText.split(/\r?\n\r?\n/);
    const blk = blocks.find((b) => /^(Final|Original)-Recipient:/im.test(b));
    if (blk) {
      const status = blk.match(/^Status:\s*(\d)\./im)?.[1];
      const rcpt = (
        blk.match(/^Final-Recipient:\s*[^;\r\n]+;\s*<?([^\s<>]+@[^\s<>]+)>?/im) ??
        blk.match(/^Original-Recipient:\s*[^;\r\n]+;\s*<?([^\s<>]+@[^\s<>]+)>?/im)
      )?.[1];
      // Временная недоставка (4.x.x) — без последствий для адреса.
      if (rcpt && status === '5') bouncedAddress = rcpt.toLowerCase();
    }
  } else {
    const auto = hdr(headers, 'auto-submitted').toLowerCase();
    if (
      /^(mailer-daemon|postmaster)$/.test(local) ||
      (auto && auto !== 'no') ||
      headers.has('x-autoreply') ||
      headers.has('x-autorespond') ||
      /auto[-_ ]?replied|auto_reply/i.test(hdr(headers, 'precedence')) ||
      /^(автоответ|auto(matic)? ?reply|out of office|вне офиса)/i.test(subject)
    ) {
      kind = 'auto_reply';
    }
  }

  return {
    from,
    subject,
    text,
    inReplyTo,
    references,
    messageId: m.messageId ? String(m.messageId) : null,
    kind,
    bouncedAddress,
    attachmentNames: m.attachments
      .map((a) => a.filename)
      .filter((n): n is string => !!n)
      .slice(0, 20)
      .map((n) => n.slice(0, 255)),
  };
}

// ---------- IMAP ----------

export interface ImapFetched {
  uid: number;
  source?: Buffer;
}

/** Часть интерфейса ImapFlow, которая нужна воркеру (в тестах подменяется). */
export interface ImapLike {
  connect(): Promise<void>;
  getMailboxLock(path: string, opts?: { readOnly?: boolean }): Promise<{ release(): void }>;
  readonly mailbox: { uidValidity: bigint | number; uidNext: number } | false;
  search(query: Record<string, unknown>, opts?: Record<string, unknown>): Promise<number[] | false>;
  fetch(range: string, query: Record<string, unknown>, opts?: Record<string, unknown>): AsyncIterable<ImapFetched>;
  logout(): Promise<void>;
  close?(): void;
}

export interface ImapConn {
  host: string;
  ip: string;
  port: number;
  /** true — сразу TLS (993); false — обычное подключение с обязательным STARTTLS (143). */
  secure: boolean;
  user: string;
  pass: string;
}

export interface ImapDeps {
  db: () => SupabaseClient;
  createClient: (c: ImapConn) => ImapLike;
  resolveHost: (host: string) => Promise<string[]>;
  secretKey: string | undefined;
}

async function resolveHostDefault(host: string): Promise<string[]> {
  if (net.isIP(host)) return [host];
  return (await dns.lookup(host, { all: true })).map((x) => x.address);
}

function createImapClient(c: ImapConn): ImapLike {
  const client = new ImapFlow({
    host: c.ip,
    port: c.port,
    secure: c.secure,
    // Порт 143: пароль уходит только после обязательного STARTTLS (без отката на открытый текст).
    doSTARTTLS: c.secure ? undefined : true,
    auth: { user: c.user, pass: c.pass },
    tls: { servername: net.isIP(c.host) ? undefined : c.host },
    logger: false,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
  });
  client.on('error', () => {});
  return client as unknown as ImapLike;
}

function defaultDeps(): ImapDeps {
  return {
    db: adminDb,
    createClient: createImapClient,
    resolveHost: resolveHostDefault,
    secretKey: process.env.EMAIL_SECRET_KEY,
  };
}

export const AUTH_ERROR = 'Неверный логин или пароль для входящих';

/** Текст без префикса: карточка ящика сама пишет «Не удаётся читать входящие: …». */
export function friendlyImapError(e: unknown): string {
  const x = e as { authenticationFailed?: boolean; code?: string };
  if (x?.authenticationFailed || x?.code === 'AUTHENTICATIONFAILED' || x?.code === 'EAUTH') return AUTH_ERROR;
  if (x?.code === 'EPRIVATE') return 'Недопустимый адрес сервера';
  if (x?.code === 'EBADPORT') return 'Недопустимый порт IMAP';
  if (x?.code === 'NOHOST') return 'Сервер входящих не указан';
  if (x?.code === 'NOKEY') return 'Почта временно недоступна';
  if (x?.code === 'ETIMEOUT') return 'Сервер входящих не отвечает';
  if (['ETIMEDOUT', 'ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ESOCKET', 'NoConnection'].includes(String(x?.code)))
    return 'Сервер входящих не отвечает';
  return `ошибка ${String(x?.code ?? 'чтения').slice(0, 60)}`;
}

const KNOWN_IMAP: Record<string, string> = {
  'smtp.gmail.com': 'imap.gmail.com',
  'smtp.yandex.ru': 'imap.yandex.ru',
  'smtp.mail.ru': 'imap.mail.ru',
};

/** Сервер входящих по серверу отправки (для ящиков, подключённых до IMAP): smtp.X → imap.X. */
export function deriveImapHost(smtpHost: string | null | undefined): string | null {
  const h = (smtpHost ?? '').trim().toLowerCase();
  if (KNOWN_IMAP[h]) return KNOWN_IMAP[h];
  return /^smtp\.[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) ? `imap.${h.slice(5)}` : null;
}

interface Account {
  id: string;
  owner_id: string;
  from_email: string;
  smtp_host: string;
  smtp_user: string;
  smtp_password_enc: string;
  imap_host: string | null;
  imap_port: number | null;
  imap_uidvalidity: number | null;
  imap_last_uid: number | null;
}

const ACC_COLS =
  'id, owner_id, from_email, smtp_host, smtp_user, smtp_password_enc, imap_host, imap_port, imap_uidvalidity, imap_last_uid';

function chk<T>(r: { data: T; error: { message: string; code?: string } | null }, what: string): T {
  if (r.error) {
    const e = new Error(`db ${what}: ${r.error.message}`) as Error & { code?: string };
    e.code = r.error.code;
    throw e;
  }
  return r.data;
}

const bare = (id: string) => id.replace(/^<|>$/g, '');

interface Matched {
  campaign_message_id: string | null;
  campaign_id: string | null;
  lead_id: string | null;
}
const NO_MATCH: Matched = { campaign_message_id: null, campaign_id: null, lead_id: null };

/** Последнее отправленное этим владельцем письмо на адрес (статус sent). null — владелец туда не писал. */
async function sentTo(db: SupabaseClient, owner: string, addr: string): Promise<Matched | null> {
  if (!addr) return null;
  const rows = chk(
    await db
      .from('campaign_messages')
      .select('id, campaign_id, lead_id')
      .eq('owner_id', owner)
      .eq('channel', 'email')
      .eq('to_address', addr)
      .eq('status', 'sent')
      .order('sent_at', { ascending: false })
      .limit(1),
    'sent to address',
  ) as { id: string; campaign_id: string; lead_id: string }[];
  return rows[0] ? { campaign_message_id: rows[0].id, campaign_id: rows[0].campaign_id, lead_id: rows[0].lead_id } : null;
}

/** Есть ли у владельца переписка (хоть одно сообщение) с этим собеседником в канале. */
export async function threadExists(db: SupabaseClient, owner: string, channel: 'email' | 'whatsapp', counterpart: string): Promise<boolean> {
  const rows = chk(
    await db.from('inbox_messages').select('id').eq('owner_id', owner).eq('channel', channel).eq('counterpart', counterpart).limit(1),
    'thread exists',
  ) as unknown[];
  return rows.length > 0;
}

async function matchCampaign(db: SupabaseClient, owner: string, ids: string[], addr: string): Promise<Matched> {
  const cands = [...new Set(ids.filter(Boolean).flatMap((i) => [bare(i), `<${bare(i)}>`]))];
  if (cands.length) {
    const rows = chk(
      await db
        .from('campaign_messages')
        .select('id, campaign_id, lead_id')
        .eq('owner_id', owner)
        .eq('channel', 'email')
        .in('provider_id', cands)
        .limit(1),
      'match by provider_id',
    ) as { id: string; campaign_id: string; lead_id: string }[];
    if (rows[0]) return { campaign_message_id: rows[0].id, campaign_id: rows[0].campaign_id, lead_id: rows[0].lead_id };
  }
  return (await sentTo(db, owner, addr)) ?? NO_MATCH;
}

/** «Стоп» от адреса, которому клиент писал: общий и личный стоп-листы, ожидающие письма → skipped. */
async function stopAddress(db: SupabaseClient, owner: string, value: string): Promise<void> {
  chk(await db.from('global_stop_list').upsert({ value, kind: 'email' }, { onConflict: 'value' }), 'global_stop_list');
  chk(
    await db
      .from('stop_list')
      .upsert({ owner_id: owner, value, kind: 'email', reason: REASON_EMAIL_STOP }, { onConflict: 'owner_id,value', ignoreDuplicates: true }),
    'stop_list',
  );
  chk(
    await db.from('campaign_messages').update({ status: 'skipped', error: UNSUB_SKIP_ERROR }).eq('to_address', value).eq('status', 'pending'),
    'skip pending',
  );
}

/** Подтверждённая недоставка: только личный стоп-лист клиента (общий не трогаем). */
async function bounceAddress(db: SupabaseClient, owner: string, value: string, messageId: string): Promise<void> {
  chk(
    await db
      .from('campaign_messages')
      .update({ status: 'failed', error: BOUNCE_ERROR })
      .eq('id', messageId)
      .eq('owner_id', owner)
      .eq('status', 'sent'),
    'bounce fail',
  );
  chk(
    await db
      .from('stop_list')
      .upsert({ owner_id: owner, value, kind: 'email', reason: BOUNCE_ERROR }, { onConflict: 'owner_id,value', ignoreDuplicates: true }),
    'stop_list',
  );
  chk(
    await db
      .from('campaign_messages')
      .update({ status: 'skipped', error: BOUNCE_ERROR })
      .eq('owner_id', owner)
      .eq('to_address', value)
      .eq('status', 'pending'),
    'skip pending',
  );
}

/** Разобранное письмо → inbox_messages + побочные действия. true — строка новая. */
export async function storeIncoming(
  db: SupabaseClient,
  acc: { id: string; owner_id: string; from_email: string },
  mail: ParsedMail,
  providerId: string,
): Promise<boolean> {
  const owner = acc.owner_id;
  const isBounce = mail.kind === 'bounce';
  const counterpart = isBounce ? (mail.bouncedAddress ?? mail.from) : mail.from;
  if (!counterpart) return false;
  // Недоставка привязывается только по адресу (заголовки письма может подделать кто угодно).
  const match = isBounce
    ? ((await sentTo(db, owner, mail.bouncedAddress ?? '')) ?? NO_MATCH)
    : await matchCampaign(db, owner, [mail.inReplyTo ?? '', ...mail.references], counterpart);
  // Храним только ответы на кампании: адресат из рассылки клиента или уже существующая переписка. Остальное — не сохраняем.
  // Недоставки обрабатываются отдельно (правило R) и этой проверке не подчиняются.
  if (!isBounce && !match.campaign_message_id && !(await threadExists(db, owner, 'email', counterpart))) return false;

  const { error } = await db.from('inbox_messages').insert({
    owner_id: owner,
    channel: 'email',
    email_account_id: acc.id,
    direction: 'in',
    counterpart,
    lead_id: match.lead_id,
    campaign_id: match.campaign_id,
    campaign_message_id: match.campaign_message_id,
    subject: mail.subject || null,
    body: mail.text,
    has_attachments: mail.attachmentNames.length > 0,
    attachment_names: mail.attachmentNames.length ? mail.attachmentNames : null,
    kind: mail.kind,
    status: 'received',
    provider_id: providerId,
    in_reply_to: mail.inReplyTo,
  });
  let inserted = true;
  if (error) {
    if (error.code !== '23505') throw new Error(`db inbox insert: ${error.message}`);
    inserted = false; // повтор: то же письмо уже сохранено
  }

  // Побочные действия идемпотентны — выполняем и при повторе (на случай сбоя между шагами).
  if (isBounce) {
    if (mail.bouncedAddress && match.campaign_message_id) {
      await bounceAddress(db, owner, mail.bouncedAddress, match.campaign_message_id);
    }
  } else if (mail.kind === 'message' && isStopMessage(mail.text)) {
    // Стоп действует только от адреса, которому этот клиент писал (иначе чужой «стоп» заблокирует любого).
    if (await sentTo(db, owner, mail.from)) await stopAddress(db, owner, mail.from);
  }
  return inserted;
}

async function saveStatus(db: SupabaseClient, id: string, patch: Record<string, unknown>): Promise<void> {
  chk(await db.from('email_accounts').update({ ...patch, imap_checked_at: new Date().toISOString() }).eq('id', id), 'imap status');
}

class Aborted extends Error {}

/** Курсор чтения: UID идут по возрастанию, поэтому сохраняем прогресс по ходу (и при обрыве), а не только в конце. */
interface Cursor {
  validity: number;
  lastUid: number;
  saved: number;
}
interface Ctl {
  aborted: boolean;
  client: ImapLike | null;
  cur: Cursor | null;
}

async function saveCursor(db: SupabaseClient, id: string, cur: Cursor | null): Promise<void> {
  if (!cur || cur.lastUid <= cur.saved) return;
  const upTo = cur.lastUid;
  chk(await db.from('email_accounts').update({ imap_uidvalidity: cur.validity, imap_last_uid: upTo }).eq('id', id), 'save imap cursor');
  cur.saved = Math.max(cur.saved, upTo);
}

async function pollInner(
  accountId: string,
  deps: ImapDeps,
  ctl: Ctl,
): Promise<{ fetched: number; stored: number }> {
  const db = deps.db();
  const acc = chk(await db.from('email_accounts').select(ACC_COLS).eq('id', accountId).maybeSingle(), 'load account') as Account | null;
  if (!acc) return { fetched: 0, stored: 0 };
  const fail = async (e: unknown) => {
    if (ctl.aborted) return { fetched: 0, stored: 0 };
    await saveStatus(db, acc.id, { imap_status: 'error', imap_error: friendlyImapError(e) });
    return { fetched: 0, stored: 0 };
  };

  let lock: { release(): void } | null = null;
  let fetched = 0;
  let stored = 0;
  try {
    // Ящик подключён до IMAP: сервер входящих берём из сервера отправки и запоминаем.
    let host = acc.imap_host;
    if (!host) {
      host = deriveImapHost(acc.smtp_host);
      if (!host) throw Object.assign(new Error('no host'), { code: 'NOHOST' });
      chk(await db.from('email_accounts').update({ imap_host: host, imap_port: 993, imap_secure: true }).eq('id', acc.id), 'save imap host');
      acc.imap_port = 993;
    }
    const port = acc.imap_port ?? 993;
    if (port !== 993 && port !== 143) throw Object.assign(new Error('bad port'), { code: 'EBADPORT' });
    if (!deps.secretKey) throw Object.assign(new Error('no key'), { code: 'NOKEY' });
    const addrs = await safeSmtpAddresses(host, deps.resolveHost);
    if (!addrs) throw Object.assign(new Error('private'), { code: 'EPRIVATE' });
    const pass = decryptSecret(acc.smtp_password_enc, deps.secretKey);
    const client = deps.createClient({ host, ip: addrs[0], port, secure: port === 993, user: acc.smtp_user, pass });
    ctl.client = client;
    await client.connect();
    lock = await client.getMailboxLock('INBOX', { readOnly: true });
    const mb = client.mailbox;
    if (!mb) throw Object.assign(new Error('no mailbox'), { code: 'NOMAILBOX' });
    const validity = Number(mb.uidValidity);
    const sameBox = acc.imap_uidvalidity != null && Number(acc.imap_uidvalidity) === validity && acc.imap_last_uid != null;
    const start = sameBox ? Number(acc.imap_last_uid) + 1 : Math.max(1, mb.uidNext - FIRST_SYNC);
    const found = await client.search({ uid: `${start}:*` }, { uid: true });
    const uids = (found || []).filter((u) => u >= start).sort((a, b) => a - b).slice(0, MAX_PER_POLL);
    let lastUid = sameBox ? Number(acc.imap_last_uid) : start - 1;
    const cur: Cursor = { validity, lastUid, saved: sameBox ? lastUid : -1 };
    ctl.cur = cur;
    const own = acc.from_email.toLowerCase();
    if (uids.length) {
      // Письма обрабатываются по одному, сразу по мере получения (не копятся в памяти).
      for await (const msg of client.fetch(uids.join(','), { uid: true, source: { maxLength: MAX_SOURCE_BYTES } }, { uid: true })) {
        if (ctl.aborted) throw new Aborted();
        fetched++;
        // Одно «плохое» письмо не должно блокировать ящик: логируем и двигаем курсор.
        try {
          if (msg.source) {
            const mail = await parseIncomingMail(msg.source);
            if (mail.from && mail.from !== own) {
              const pid = mail.messageId ?? `imap:${acc.id}:${validity}:${msg.uid}`;
              if (await storeIncoming(db, acc, mail, pid)) stored++;
            }
          }
        } catch (e) {
          console.error('imap message failed', acc.id, msg.uid, e instanceof Error ? e.message : e);
        }
        lastUid = Math.max(lastUid, msg.uid);
        cur.lastUid = lastUid;
        if (fetched % CURSOR_EVERY === 0) {
          await saveCursor(db, acc.id, cur).catch((e) => console.error('imap cursor save failed', acc.id, e instanceof Error ? e.message : e));
        }
      }
    }
    if (ctl.aborted) throw new Aborted();
    await saveStatus(db, acc.id, {
      imap_status: 'ok',
      imap_error: null,
      imap_uidvalidity: validity,
      imap_last_uid: uids.length ? lastUid : Math.max(lastUid, mb.uidNext - 1),
    });
    return { fetched, stored };
  } catch (e) {
    // Обрыв (таймаут, сеть): то, что уже обработано, не читаем заново.
    await saveCursor(db, acc.id, ctl.cur).catch((er) => console.error('imap cursor save failed', acc.id, er instanceof Error ? er.message : er));
    if (e instanceof Aborted) return { fetched, stored };
    return await fail(e);
  } finally {
    try {
      lock?.release();
    } catch {
      /* ignore */
    }
    try {
      await ctl.client?.logout();
    } catch {
      /* ignore */
    }
  }
}

/** Читает новые письма ящика. Ошибки входа/сети не бросает: пишет imap_status='error' (отправка не затрагивается). */
export async function pollMailbox(
  accountId: string,
  deps: ImapDeps = defaultDeps(),
  timeoutMs: number = MAILBOX_TIMEOUT_MS,
): Promise<{ fetched: number; stored: number }> {
  const ctl: Ctl = { aborted: false, client: null, cur: null };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), timeoutMs);
  });
  const work = pollInner(accountId, deps, ctl);
  work.catch(() => {});
  try {
    const r = await Promise.race([work, timeout]);
    if (r !== 'timeout') return r;
    ctl.aborted = true;
    try {
      ctl.client?.close?.();
    } catch {
      /* ignore */
    }
    await saveCursor(deps.db(), accountId, ctl.cur).catch((e) => console.error('imap cursor save failed', accountId, e instanceof Error ? e.message : e));
    await saveStatus(deps.db(), accountId, { imap_status: 'error', imap_error: friendlyImapError({ code: 'ETIMEOUT' }) });
    return { fetched: 0, stored: 0 };
  } finally {
    clearTimeout(timer);
  }
}

export interface ImapTickStats {
  accounts: number;
  fetched: number;
  stored: number;
}

/** Все ящики с включённым чтением входящих, по одному, общий дедлайн 4 минуты. only — ограничить список (тесты). */
export async function runImapTick(
  deps: ImapDeps = defaultDeps(),
  now: () => number = Date.now,
  only?: string[],
): Promise<ImapTickStats> {
  const db = deps.db();
  let q = db
    .from('email_accounts')
    .select('id, smtp_host, imap_host, imap_status, imap_error, imap_checked_at')
    .eq('imap_enabled', true)
    .in('status', ['ok', 'paused'])
    .order('imap_checked_at', { ascending: true, nullsFirst: true });
  if (only) q = q.in('id', only);
  const rows = chk(await q, 'list imap accounts') as {
    id: string;
    smtp_host: string;
    imap_host: string | null;
    imap_status: string | null;
    imap_error: string | null;
    imap_checked_at: string | null;
  }[];
  const t0 = now();
  const s: ImapTickStats = { accounts: 0, fetched: 0, stored: 0 };
  for (const r of rows) {
    if (now() - t0 > TICK_DEADLINE_MS) break;
    if (!r.imap_host && !deriveImapHost(r.smtp_host)) continue;
    // После ошибки входа не стучимся час: иначе Gmail/Yandex заблокируют ящик за частые неверные пароли.
    if (
      r.imap_status === 'error' &&
      r.imap_error === AUTH_ERROR &&
      r.imap_checked_at &&
      now() - new Date(r.imap_checked_at).getTime() < AUTH_BACKOFF_MS
    ) {
      continue;
    }
    try {
      const x = await pollMailbox(r.id, deps);
      s.accounts++;
      s.fetched += x.fetched;
      s.stored += x.stored;
    } catch (e) {
      console.error('pollMailbox failed', r.id, e instanceof Error ? e.message : e);
    }
  }
  return s;
}
