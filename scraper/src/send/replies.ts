// Ответы клиента из кабинета (inbox_messages out/queued): шаг в начале тика отправки.
// Личные ответы: без окна отправки, дневных лимитов и пауз между сообщениями, письма без футера отписки.
import { decryptSecret } from '../secret';
import { check, rpc, sdb, updateAccount } from './db';
import type { SendDeps, TickStats } from './sender';
import type { SendResult } from './whatsapp';
import type { EmailSendResult, SendEmailAccount } from './email';

const HOUR = 3600_000;
const MAX_ATTEMPTS = 3;
/** Сколько ответов берём за тик. */
const BATCH = 20;

interface ReplyRow {
  id: string;
  owner_id: string;
  channel: 'whatsapp' | 'email';
  wa_account_id: string | null;
  email_account_id: string | null;
  counterpart: string;
  subject: string | null;
  body: string;
  attempts: number;
}

interface WaAcc {
  id: string;
  instance_name: string | null;
  consecutive_errors: number;
}
interface MailAcc extends SendEmailAccount {
  id: string;
  smtp_password_enc: string;
  consecutive_errors: number;
}

const iso = (d: Date) => d.toISOString();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function patch(id: string, from: string, p: Record<string, unknown>): Promise<void> {
  check(await sdb().from('inbox_messages').update(p).eq('id', id).eq('status', from), 'update reply');
}

/** Назад в очередь без штрафов: аккаунт временно не готов. */
const requeue = (id: string) => patch(id, 'sending', { status: 'queued', claimed_at: null, attempted_at: null });

async function markAttempted(id: string): Promise<boolean> {
  const rows = check(
    await sdb().from('inbox_messages').update({ attempted_at: new Date().toISOString() }).eq('id', id).eq('status', 'sending').select('id'),
    'reply attempted',
  ) as { id: string }[];
  return rows.length === 1;
}

/** sending → sent (+ id у провайдера); счётчик дня. До 3 попыток; неудача — громко в лог (зависшее станет failed, без повтора). */
async function markSent(deps: SendDeps, m: ReplyRow, kind: 'wa' | 'email', accountId: string, providerId: string | null, day: string): Promise<boolean> {
  let last: unknown = null;
  for (let i = 0; i < 3; i++) {
    try {
      const base = { status: 'sent', sent_at: iso(deps.now()), error: null };
      let r = await sdb().from('inbox_messages').update({ ...base, provider_id: providerId }).eq('id', m.id).eq('status', 'sending').select('id');
      // Тот же id уже записан эхом/другой строкой (уникальный индекс): отметим sent без provider_id.
      if (r.error?.code === '23505') r = await sdb().from('inbox_messages').update(base).eq('id', m.id).eq('status', 'sending').select('id');
      if (r.error) throw new Error(r.error.message);
      if (r.data?.length === 1) {
        await rpc<number>('bump_usage', { p_kind: kind, p_account: accountId, p_owner: m.owner_id, p_day: day }).catch((e) =>
          console.error('[replies] bump_usage', m.id, e instanceof Error ? e.message : e),
        );
        await updateAccount(kind === 'wa' ? 'wa_accounts' : 'email_accounts', accountId, { consecutive_errors: 0 }).catch(() => {});
        return true;
      }
      last = 'сообщение уже не sending';
      break;
    } catch (e) {
      last = e;
    }
    if (i < 2) await sleep(deps.retryDelayMs ?? 1000);
  }
  console.error('[replies] !!! ОТВЕТ ОТПРАВЛЕН, НО НЕ ОТМЕЧЕН sent', m.id, last instanceof Error ? last.message : last);
  return false;
}

async function handleResult(
  deps: SendDeps,
  stats: TickStats,
  kind: 'wa' | 'email',
  acc: { id: string; consecutive_errors: number },
  m: ReplyRow,
  r: SendResult | EmailSendResult,
  day: string,
): Promise<void> {
  const table = kind === 'wa' ? 'wa_accounts' : 'email_accounts';
  if (r.ok) {
    if (await markSent(deps, m, kind, acc.id, r.id ?? null, day)) stats.sent++;
    else stats.failed++;
    return;
  }
  switch (r.kind) {
    case 'no_whatsapp':
    case 'recipient':
      await patch(m.id, 'sending', { status: 'failed', error: r.kind === 'no_whatsapp' ? 'Нет WhatsApp' : r.message });
      stats.failed++;
      return;
    case 'banned':
    case 'disconnected':
      // Канал не работает: ответ ждёт в очереди, пока клиент не переподключит номер/ящик.
      await requeue(m.id);
      await updateAccount(table, acc.id, { status: kind === 'email' ? 'error' : r.kind, last_error: r.message });
      stats.requeued++;
      return;
    default: {
      const attempts = m.attempts + 1;
      if (attempts >= MAX_ATTEMPTS) {
        await patch(m.id, 'sending', { status: 'failed', attempts, error: `Не удалось отправить после ${MAX_ATTEMPTS} попыток` });
        stats.failed++;
      } else {
        await patch(m.id, 'sending', { status: 'queued', attempts, claimed_at: null, attempted_at: null, error: r.message });
        stats.requeued++;
      }
      const errors = acc.consecutive_errors + 1;
      const p: Record<string, unknown> = { last_error: r.message };
      if (errors >= 3) {
        p.paused_until = iso(new Date(deps.now().getTime() + HOUR));
        p.consecutive_errors = 0;
        p.last_error = `Пауза на 1 час после 3 ошибок подряд: ${r.message}`;
      } else {
        p.consecutive_errors = errors;
      }
      await updateAccount(table, acc.id, p);
    }
  }
}

/** Message-ID последнего входящего письма переписки (для In-Reply-To/References). */
async function lastInboundMessageId(m: ReplyRow): Promise<string | null> {
  const rows = check(
    await sdb()
      .from('inbox_messages')
      .select('provider_id')
      .eq('owner_id', m.owner_id)
      .eq('channel', 'email')
      .eq('direction', 'in')
      .eq('counterpart', m.counterpart)
      .not('provider_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(5),
    'last inbound',
  ) as { provider_id: string }[];
  return rows.find((r) => r.provider_id.startsWith('<'))?.provider_id ?? null;
}

async function sendOne(deps: SendDeps, stats: TickStats, m: ReplyRow, day: string): Promise<void> {
  if (m.channel === 'whatsapp') {
    const acc = check(
      await sdb().from('wa_accounts').select('id, instance_name, consecutive_errors').eq('id', m.wa_account_id!).maybeSingle(),
      'reply wa account',
    ) as WaAcc | null;
    if (!acc?.instance_name) return requeue(m.id);
    if (!(await markAttempted(m.id))) return;
    const r: SendResult = await deps.sendWhatsApp(acc.instance_name, m.counterpart, m.body).catch((e) => ({
      ok: false as const,
      kind: 'error' as const,
      message: String(e instanceof Error ? e.message : e).slice(0, 200),
    }));
    return handleResult(deps, stats, 'wa', acc, m, r, day);
  }

  const acc = check(
    await sdb()
      .from('email_accounts')
      .select('id, from_name, from_email, smtp_host, smtp_port, smtp_secure, smtp_user, smtp_password_enc, consecutive_errors')
      .eq('id', m.email_account_id!)
      .maybeSingle(),
    'reply email account',
  ) as MailAcc | null;
  if (!acc) return requeue(m.id);
  if (!deps.secretKey) {
    console.error('[replies] EMAIL_SECRET_KEY не задан — письма не отправляются');
    return requeue(m.id);
  }
  let password: string;
  try {
    password = decryptSecret(acc.smtp_password_enc, deps.secretKey);
  } catch (e) {
    console.error('[replies] decrypt failed', acc.id, e instanceof Error ? e.message : e);
    await updateAccount('email_accounts', acc.id, { status: 'error', last_error: 'Не удалось расшифровать пароль — подключите почту заново' });
    return requeue(m.id);
  }
  const inReplyTo = await lastInboundMessageId(m);
  if (!(await markAttempted(m.id))) return;
  const r = await deps
    .sendEmail(acc, password, { to: m.counterpart, subject: m.subject ?? '', body: m.body, ...(inReplyTo ? { inReplyTo } : {}) })
    .catch((e) => ({ ok: false as const, kind: 'error' as const, message: String(e instanceof Error ? e.message : e).slice(0, 200) }));
  return handleResult(deps, stats, 'email', acc, m, r, day);
}

/** Шаг тика: освободить зависшие, захватить очередь ответов и отправить. */
export async function sendReplies(deps: SendDeps, stats: TickStats, day: string): Promise<void> {
  const owners = deps.onlyOwners ?? null;
  await rpc<number>('release_stuck_replies', { p_owners: owners });
  const rows = (await rpc<ReplyRow[]>('claim_queued_replies', { p_limit: BATCH, p_now: iso(deps.now()), p_owners: owners })) ?? [];
  for (const m of rows) {
    await sendOne(deps, stats, m, day).catch(async (e) => {
      console.error('[replies] send failed', m.id, e instanceof Error ? e.message : e);
      await requeue(m.id).catch(() => {});
    });
  }
}
