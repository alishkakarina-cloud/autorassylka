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
const MAX_PER_POLL = 200;
const FIRST_SYNC = 50;
const MAX_SOURCE_BYTES = 2_000_000;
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

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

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
    .replace(/<\/?[a-z][^>]*>/gi, ' ')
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

export async function parseIncomingMail(raw: Buffer): Promise<ParsedMail> {
  const m = await simpleParser(raw, { skipImageLinks: true });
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
  const references = (Array.isArray(refsRaw) ? refsRaw : refsRaw ? [refsRaw] : []).map(String);
  const inReplyTo = m.inReplyTo ? String(m.inReplyTo) : null;

  const local = from.split('@')[0] ?? '';
  const ctype = hdr(headers, 'content-type').toLowerCase();
  const dsnPart = m.attachments.find((a) => a.contentType === 'message/delivery-status');
  const isBounce =
    /^(mailer-daemon|postmaster)$/.test(local) ||
    ctype.includes('delivery-status') ||
    /undelivered|delivery status notification|undeliverable|delivery failure|returned mail|недоставлен|не доставлен/i.test(subject);

  let bouncedAddress: string | null = null;
  let kind: MailKind = 'message';
  if (isBounce) {
    kind = 'bounce';
    const dsn = dsnPart ? dsnPart.content.toString('utf8') : '';
    const status = dsn.match(/^Status:\s*(\d)\./im)?.[1];
    const soft = status === '4';
    const fin = dsn.match(/^Final-Recipient:\s*rfc822;\s*<?([^\s<>]+@[^\s<>]+)>?/im)?.[1];
    const failed = hdr(headers, 'x-failed-recipients').match(EMAIL_RE)?.[0];
    const inText = (m.text ?? '').match(EMAIL_RE)?.[0];
    const cand = (fin ?? failed ?? inText ?? '').toLowerCase();
    // Временная недоставка (4.x.x) — адрес в стоп-лист не отправляем.
    if (cand && !soft && !/^(mailer-daemon|postmaster)@/.test(cand)) bouncedAddress = cand;
  } else {
    const auto = hdr(headers, 'auto-submitted').toLowerCase();
    if (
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
    attachmentNames: m.attachments.map((a) => a.filename).filter((n): n is string => !!n),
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
  getMailboxLock(path: string): Promise<{ release(): void }>;
  readonly mailbox: { uidValidity: bigint | number; uidNext: number } | false;
  search(query: Record<string, unknown>, opts?: Record<string, unknown>): Promise<number[] | false>;
  fetch(range: string, query: Record<string, unknown>, opts?: Record<string, unknown>): AsyncIterable<ImapFetched>;
  logout(): Promise<void>;
}

export interface ImapConn {
  host: string;
  ip: string;
  port: number;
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

export function friendlyImapError(e: unknown): string {
  const x = e as { authenticationFailed?: boolean; code?: string; responseText?: string; message?: string };
  if (x?.authenticationFailed || x?.code === 'AUTHENTICATIONFAILED' || x?.code === 'EAUTH') return 'Неверный логин или пароль для входящих';
  if (x?.code === 'EPRIVATE') return 'Недопустимый адрес сервера';
  if (x?.code === 'NOHOST') return 'Не указан сервер входящих';
  if (x?.code === 'NOKEY') return 'Почта временно недоступна';
  if (['ETIMEDOUT', 'ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ESOCKET', 'ETIMEOUT', 'NoConnection'].includes(String(x?.code)))
    return 'Сервер входящих не отвечает';
  return `Не удаётся прочитать входящие: ${String(x?.code ?? 'ошибка').slice(0, 60)}`;
}

interface Account {
  id: string;
  owner_id: string;
  from_email: string;
  smtp_user: string;
  smtp_password_enc: string;
  imap_host: string | null;
  imap_port: number | null;
  imap_secure: boolean | null;
  imap_uidvalidity: number | null;
  imap_last_uid: number | null;
}

const ACC_COLS =
  'id, owner_id, from_email, smtp_user, smtp_password_enc, imap_host, imap_port, imap_secure, imap_uidvalidity, imap_last_uid';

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

async function matchCampaign(db: SupabaseClient, owner: string, ids: string[], addr: string): Promise<Matched> {
  const none: Matched = { campaign_message_id: null, campaign_id: null, lead_id: null };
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
  if (!addr) return none;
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
    'match by address',
  ) as { id: string; campaign_id: string; lead_id: string }[];
  return rows[0] ? { campaign_message_id: rows[0].id, campaign_id: rows[0].campaign_id, lead_id: rows[0].lead_id } : none;
}

async function stopAddress(db: SupabaseClient, owner: string, value: string, reason: string, global: boolean): Promise<void> {
  if (global) chk(await db.from('global_stop_list').upsert({ value, kind: 'email' }, { onConflict: 'value' }), 'global_stop_list');
  chk(
    await db
      .from('stop_list')
      .upsert({ owner_id: owner, value, kind: 'email', reason }, { onConflict: 'owner_id,value', ignoreDuplicates: true }),
    'stop_list',
  );
  if (global) {
    chk(
      await db.from('campaign_messages').update({ status: 'skipped', error: UNSUB_SKIP_ERROR }).eq('to_address', value).eq('status', 'pending'),
      'skip pending',
    );
  } else {
    chk(
      await db
        .from('campaign_messages')
        .update({ status: 'skipped', error: UNSUB_SKIP_ERROR })
        .eq('owner_id', owner)
        .eq('to_address', value)
        .eq('status', 'pending'),
      'skip pending',
    );
  }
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
  const match = await matchCampaign(db, owner, [mail.inReplyTo ?? '', ...mail.references], counterpart);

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
    if (mail.bouncedAddress) {
      if (match.campaign_message_id) {
        chk(
          await db
            .from('campaign_messages')
            .update({ status: 'failed', error: BOUNCE_ERROR })
            .eq('id', match.campaign_message_id)
            .eq('owner_id', owner),
          'bounce fail',
        );
      }
      await stopAddress(db, owner, mail.bouncedAddress, BOUNCE_ERROR, false);
    }
  } else if (mail.kind === 'message' && isStopMessage(mail.text)) {
    await stopAddress(db, owner, mail.from, REASON_EMAIL_STOP, true);
  }
  return inserted;
}

async function saveStatus(db: SupabaseClient, id: string, patch: Record<string, unknown>): Promise<void> {
  chk(await db.from('email_accounts').update({ ...patch, imap_checked_at: new Date().toISOString() }).eq('id', id), 'imap status');
}

/** Читает новые письма ящика. Ошибки входа/сети не бросает: пишет imap_status='error' (отправка не затрагивается). */
export async function pollMailbox(accountId: string, deps: ImapDeps = defaultDeps()): Promise<{ fetched: number; stored: number }> {
  const db = deps.db();
  const acc = chk(await db.from('email_accounts').select(ACC_COLS).eq('id', accountId).maybeSingle(), 'load account') as Account | null;
  if (!acc) return { fetched: 0, stored: 0 };
  const fail = async (e: unknown) => {
    await saveStatus(db, acc.id, { imap_status: 'error', imap_error: friendlyImapError(e) });
    return { fetched: 0, stored: 0 };
  };

  let client: ImapLike | null = null;
  let lock: { release(): void } | null = null;
  let fetched = 0;
  let stored = 0;
  try {
    if (!acc.imap_host) throw Object.assign(new Error('no host'), { code: 'NOHOST' });
    if (!deps.secretKey) throw Object.assign(new Error('no key'), { code: 'NOKEY' });
    const addrs = await safeSmtpAddresses(acc.imap_host, deps.resolveHost);
    if (!addrs) throw Object.assign(new Error('private'), { code: 'EPRIVATE' });
    const pass = decryptSecret(acc.smtp_password_enc, deps.secretKey);
    client = deps.createClient({
      host: acc.imap_host,
      ip: addrs[0],
      port: acc.imap_port ?? 993,
      secure: acc.imap_secure ?? true,
      user: acc.smtp_user,
      pass,
    });
    await client.connect();
    lock = await client.getMailboxLock('INBOX');
    const mb = client.mailbox;
    if (!mb) throw Object.assign(new Error('no mailbox'), { code: 'NOMAILBOX' });
    const validity = Number(mb.uidValidity);
    let start: number;
    if (acc.imap_uidvalidity == null || Number(acc.imap_uidvalidity) !== validity || acc.imap_last_uid == null) {
      start = Math.max(1, mb.uidNext - FIRST_SYNC);
    } else {
      start = Number(acc.imap_last_uid) + 1;
    }
    const found = await client.search({ uid: `${start}:*` }, { uid: true });
    const uids = (found || []).filter((u) => u >= start).sort((a, b) => a - b).slice(0, MAX_PER_POLL);
    let lastUid = validity === Number(acc.imap_uidvalidity) && acc.imap_last_uid != null ? Number(acc.imap_last_uid) : start - 1;
    const rows: ImapFetched[] = [];
    if (uids.length) {
      // BODY.PEEK: письма остаются непрочитанными.
      for await (const msg of client.fetch(uids.join(','), { uid: true, source: { maxLength: MAX_SOURCE_BYTES } }, { uid: true })) {
        rows.push(msg);
      }
      rows.sort((a, b) => a.uid - b.uid);
    }
    const own = acc.from_email.toLowerCase();
    for (const row of rows) {
      fetched++;
      if (row.source) {
        const mail = await parseIncomingMail(row.source);
        if (mail.from && mail.from !== own) {
          const pid = mail.messageId ?? `imap:${acc.id}:${validity}:${row.uid}`;
          if (await storeIncoming(db, acc, mail, pid)) stored++;
        }
      }
      lastUid = Math.max(lastUid, row.uid);
    }
    await saveStatus(db, acc.id, {
      imap_status: 'ok',
      imap_error: null,
      imap_uidvalidity: validity,
      imap_last_uid: Math.max(lastUid, uids.length ? lastUid : mb.uidNext - 1),
    });
    return { fetched, stored };
  } catch (e) {
    return await fail(e);
  } finally {
    try {
      lock?.release();
    } catch {
      /* ignore */
    }
    try {
      await client?.logout();
    } catch {
      /* ignore */
    }
  }
}

export interface ImapTickStats {
  accounts: number;
  fetched: number;
  stored: number;
}

/** Все ящики с включённым чтением входящих, по одному, общий дедлайн 4 минуты. */
export async function runImapTick(deps: ImapDeps = defaultDeps(), now: () => number = Date.now): Promise<ImapTickStats> {
  const db = deps.db();
  const rows = chk(
    await db
      .from('email_accounts')
      .select('id')
      .eq('imap_enabled', true)
      .not('imap_host', 'is', null)
      .in('status', ['ok', 'paused'])
      .order('imap_checked_at', { ascending: true, nullsFirst: true }),
    'list imap accounts',
  ) as { id: string }[];
  const t0 = now();
  const s: ImapTickStats = { accounts: 0, fetched: 0, stored: 0 };
  for (const r of rows) {
    if (now() - t0 > TICK_DEADLINE_MS) break;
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
