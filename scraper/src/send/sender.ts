// Тик движка отправки: раз в минуту (n8n → POST /jobs/send-tick).
import { decryptSecret } from '../secret';
import { inSendWindow, nextDelaySeconds } from './schedule';
import { warmupLimit } from './limits';
import { sendWhatsApp as sendWhatsAppDefault, type SendResult } from './whatsapp';
import { sendEmail as sendEmailDefault, verifyEmailAccount, type EmailSendResult, type OutgoingEmail, type SendEmailAccount } from './email';
import { sendReplies } from './replies';
import { materializeCampaign, STALE_MATERIALIZE_MS } from './materialize';
import {
  campaignsToMaterialize,
  loadProfile,
  ownerEmailAccounts,
  ownerWaAccounts,
  check,
  rpc,
  runningCampaigns,
  sdb,
  updateAccount,
  updateMessage,
  verifyingEmailIds,
  type CampaignRow,
  type MessageRow,
  type ProfileRow,
} from './db';

export interface SendDeps {
  now: () => Date;
  rnd: () => number;
  sendWhatsApp: (instance: string, toE164: string, text: string) => Promise<SendResult>;
  sendEmail: (acc: SendEmailAccount, password: string, msg: OutgoingEmail) => Promise<EmailSendResult>;
  verifyEmail: (id: string) => Promise<void>;
  secretKey: string | undefined;
  /** Пауза между повторами отметки sent (по умолчанию 1 с). */
  retryDelayMs?: number;
  /** Только для тестов: ограничить тик этими клиентами (иначе — все). */
  onlyOwners?: string[];
}

export function defaultSendDeps(): SendDeps {
  return {
    now: () => new Date(),
    rnd: Math.random,
    sendWhatsApp: (i, t, x) => sendWhatsAppDefault(i, t, x),
    sendEmail: (a, p, m) => sendEmailDefault(a, p, m),
    verifyEmail: (id) => verifyEmailAccount(id),
    secretKey: process.env.EMAIL_SECRET_KEY,
  };
}

export interface TickStats {
  sent: number;
  failed: number;
  skipped: number;
  requeued: number;
}

const HOUR = 3600_000;
/** Временных ошибок на одно сообщение до failed. */
const MAX_ATTEMPTS = 3;
const STOPPED = 'В стоп-листе';
export const ACCESS_NOTE = 'Доступ закончился — рассылка приостановлена';

/** Тот же расчёт, что lib/access.ts accessState. */
export function accessState(p: Pick<ProfileRow, 'role' | 'is_blocked' | 'access_until'>, now: Date): 'ok' | 'blocked' | 'expired' {
  if (p.is_blocked) return 'blocked';
  if (p.role === 'admin') return 'ok';
  if (p.access_until && new Date(p.access_until).getTime() < now.getTime()) return 'expired';
  return 'ok';
}

/** Календарный день счётчиков (по Бишкеку, как прогрев номеров). */
export function usageDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bishkek' }).format(now);
}

const iso = (d: Date) => d.toISOString();
const usesWa = (c: CampaignRow) => c.channel === 'whatsapp' || c.channel === 'both';
const usesEmail = (c: CampaignRow) => c.channel === 'email' || c.channel === 'both';
const ready = (a: { paused_until: string | null; next_send_at: string | null }, now: Date) =>
  (!a.paused_until || new Date(a.paused_until).getTime() <= now.getTime()) &&
  (!a.next_send_at || new Date(a.next_send_at).getTime() <= now.getTime());

type Kind = 'wa' | 'email';
const TABLE = { wa: 'wa_accounts', email: 'email_accounts' } as const;

interface Ctx {
  deps: SendDeps;
  now: Date;
  day: string;
  stats: TickStats;
  campaigns: Map<string, CampaignRow>;
}

/** Следующая отправка с аккаунта: пауза отсчитывается от момента ответа провайдера (свежее время). */
function delayFor(ctx: Ctx, kind: Kind, campaignId: string): Date {
  const c = ctx.campaigns.get(campaignId);
  const [min, max] = kind === 'wa' ? [c?.wa_delay_min ?? 60, c?.wa_delay_max ?? 180] : [c?.email_delay_min ?? 60, c?.email_delay_max ?? 120];
  return new Date(ctx.deps.now().getTime() + nextDelaySeconds(min, max, ctx.deps.rnd) * 1000);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Отметка «вызываем провайдера» (только из sending). Если сообщение уже не sending — не отправляем.
 * После неё зависшее сообщение не уйдёт повторно (release_stuck_messages → failed).
 */
async function markAttempted(id: string): Promise<boolean> {
  const rows = check(
    await sdb().from('campaign_messages').update({ attempted_at: new Date().toISOString() }).eq('id', id).eq('status', 'sending').select('id'),
    'attempted',
  ) as { id: string }[];
  return rows.length === 1;
}

/** sending → sent: до 3 попыток с паузой 1 с; неудача — громко в лог (сообщение потом станет failed, без повтора). */
async function markSent(ctx: Ctx, kind: Kind, m: MessageRow): Promise<boolean> {
  const next = iso(delayFor(ctx, kind, m.campaign_id));
  let last: unknown = null;
  for (let i = 0; i < 3; i++) {
    try {
      if (await rpc<boolean>('mark_message_sent', { p_message: m.id, p_day: ctx.day, p_next_send_at: next })) return true;
      last = 'mark_message_sent вернул false';
    } catch (e) {
      last = e;
    }
    if (i < 2) await sleep(ctx.deps.retryDelayMs ?? 1000);
  }
  console.error('[send-tick] !!! СООБЩЕНИЕ ОТПРАВЛЕНО, НО НЕ ОТМЕЧЕНО sent', m.id, last instanceof Error ? last.message : last);
  return false;
}

async function claim(
  ctx: Ctx,
  channel: 'whatsapp' | 'email',
  accountId: string,
  owner: string,
  campaignIds: string[],
  accountLimit: number,
): Promise<MessageRow | null> {
  const rows = await rpc<MessageRow[]>('claim_next_message', {
    p_channel: channel,
    p_account: accountId,
    p_owner: owner,
    p_campaigns: campaignIds,
    p_now: iso(ctx.now),
    p_day: ctx.day,
    p_account_limit: accountLimit,
  });
  return rows?.[0] ?? null;
}

/** Повторная проверка стоп-листов после захвата (получателя могли добавить между выборкой и отправкой). */
async function stoppedAfterClaim(ctx: Ctx, kind: Kind, accountId: string, m: MessageRow): Promise<boolean> {
  if (!(await rpc<boolean>('is_stopped', { p_owner: m.owner_id, p_value: m.to_address }))) return false;
  await updateMessage(m.id, 'sending', { status: 'skipped', error: STOPPED });
  await updateAccount(TABLE[kind], accountId, { next_send_at: iso(ctx.now) });
  ctx.stats.skipped++;
  return true;
}

async function handleResult(
  ctx: Ctx,
  kind: Kind,
  acc: { id: string; consecutive_errors: number },
  m: MessageRow,
  r: SendResult | EmailSendResult,
): Promise<void> {
  const table = TABLE[kind];
  if (r.ok) {
    // id сообщения у провайдера (key.id Evolution / Message-ID письма): по нему приходят статусы доставки и ответы.
    if (r.id) {
      await updateMessage(m.id, 'sending', { provider_id: r.id }).catch((e) => console.error('[send-tick] provider_id', m.id, e instanceof Error ? e.message : e));
    }
    if (await markSent(ctx, kind, m)) ctx.stats.sent++;
    else ctx.stats.failed++;
    return;
  }
  const accountCol = kind === 'wa' ? 'wa_account_id' : 'email_account_id';
  switch (r.kind) {
    case 'no_whatsapp':
      await updateMessage(m.id, 'sending', { status: 'skipped', error: 'Нет WhatsApp' });
      await updateAccount(table, acc.id, { next_send_at: iso(delayFor(ctx, kind, m.campaign_id)) });
      ctx.stats.skipped++;
      return;
    case 'banned':
    case 'disconnected': {
      // Канал не работает: сообщение возвращается в очередь (уйдёт с другого номера/ящика).
      await updateMessage(m.id, 'sending', { status: 'pending', claimed_at: null, attempted_at: null, [accountCol]: null });
      const status = kind === 'email' ? 'error' : r.kind;
      await updateAccount(table, acc.id, { status, last_error: r.message, next_send_at: null });
      ctx.stats.requeued++;
      return;
    }
    case 'recipient':
      await updateMessage(m.id, 'sending', { status: 'failed', error: r.message });
      await updateAccount(table, acc.id, { next_send_at: iso(delayFor(ctx, kind, m.campaign_id)) });
      ctx.stats.failed++;
      return;
    default: {
      // Временная ошибка (сеть, таймаут, 5xx/4xx): сообщение назад в очередь, счётчик ошибок аккаунта +1.
      // Потолок попыток: сообщение, которое провайдер упорно отклоняет, не крутится в очереди вечно.
      const attempts = (m.attempts ?? 0) + 1;
      if (attempts >= MAX_ATTEMPTS) {
        await updateMessage(m.id, 'sending', { status: 'failed', attempts, error: `Не удалось отправить после ${MAX_ATTEMPTS} попыток` });
        ctx.stats.failed++;
      } else {
        await updateMessage(m.id, 'sending', { status: 'pending', attempts, claimed_at: null, attempted_at: null, [accountCol]: null, error: r.message });
        ctx.stats.requeued++;
      }
      const errors = acc.consecutive_errors + 1;
      const patch: Record<string, unknown> = { next_send_at: iso(delayFor(ctx, kind, m.campaign_id)), last_error: r.message };
      if (errors >= 3) {
        patch.paused_until = iso(new Date(ctx.deps.now().getTime() + HOUR));
        patch.consecutive_errors = 0;
        patch.last_error = `Пауза на 1 час после 3 ошибок подряд: ${r.message}`;
      } else {
        patch.consecutive_errors = errors;
      }
      await updateAccount(table, acc.id, patch);
    }
  }
}

async function sendForOwner(ctx: Ctx, owner: string, campaigns: CampaignRow[]): Promise<void> {
  ctx.now = ctx.deps.now();
  ctx.day = usageDay(ctx.now);
  const profile = await loadProfile(owner);
  if (!profile || accessState(profile, ctx.now) !== 'ok') {
    // Доступ закончился/заблокирован: кампании остаются running, но клиент видит причину.
    for (const c of campaigns.filter((x) => x.note !== ACCESS_NOTE)) {
      check(await sdb().from('campaigns').update({ note: ACCESS_NOTE }).eq('id', c.id).eq('status', 'running'), 'access note');
    }
    return;
  }
  for (const c of campaigns.filter((x) => x.note === ACCESS_NOTE)) {
    check(await sdb().from('campaigns').update({ note: null }).eq('id', c.id).eq('note', ACCESS_NOTE), 'clear note');
  }
  await rpc<number>('skip_stopped_messages', { p_owner: owner });

  const open = campaigns.filter((c) => inSendWindow(ctx.now, c));
  if (!open.length) return;
  const waIds = open.filter(usesWa).map((c) => c.id);
  const emailIds = open.filter(usesEmail).map((c) => c.id);

  if (waIds.length) {
    for (const acc of await ownerWaAccounts(owner)) {
      if (!ready(acc, ctx.now)) continue;
      const limit = warmupLimit(new Date(acc.warmup_started_at ?? acc.connected_at ?? acc.created_at), acc.daily_limit, ctx.now);
      const m = await claim(ctx, 'whatsapp', acc.id, owner, waIds, limit);
      if (!m || (await stoppedAfterClaim(ctx, 'wa', acc.id, m))) continue;
      if (!(await markAttempted(m.id))) continue;
      const r: SendResult = acc.instance_name
        ? await ctx.deps.sendWhatsApp(acc.instance_name, m.to_address, m.body).catch((e) => ({
            ok: false as const,
            kind: 'error' as const,
            message: String(e instanceof Error ? e.message : e).slice(0, 200),
          }))
        : { ok: false, kind: 'disconnected', message: 'Номер не подключён' };
      await handleResult(ctx, 'wa', acc, m, r);
    }
  }

  if (emailIds.length) {
    for (const acc of await ownerEmailAccounts(owner)) {
      if (!ready(acc, ctx.now)) continue;
      if (!ctx.deps.secretKey) {
        console.error('[send-tick] EMAIL_SECRET_KEY не задан — письма не отправляются');
        break;
      }
      let password: string;
      try {
        password = decryptSecret(acc.smtp_password_enc, ctx.deps.secretKey);
      } catch (e) {
        console.error('[send-tick] decrypt failed', acc.id, e instanceof Error ? e.message : e);
        await updateAccount('email_accounts', acc.id, { status: 'error', last_error: 'Не удалось расшифровать пароль — подключите почту заново' });
        continue;
      }
      const m = await claim(ctx, 'email', acc.id, owner, emailIds, acc.daily_limit);
      if (!m || (await stoppedAfterClaim(ctx, 'email', acc.id, m))) continue;
      if (!m.unsubscribe_token) {
        await updateMessage(m.id, 'sending', { status: 'failed', error: 'Нет ссылки отписки' });
        await updateAccount('email_accounts', acc.id, { next_send_at: iso(ctx.now) });
        ctx.stats.failed++;
        continue;
      }
      if (!(await markAttempted(m.id))) continue;
      const r = await ctx.deps
        .sendEmail(acc, password, { to: m.to_address, subject: m.subject ?? '', body: m.body, unsubscribeToken: m.unsubscribe_token })
        .catch((e) => ({ ok: false as const, kind: 'error' as const, message: String(e instanceof Error ? e.message : e).slice(0, 200) }));
      await handleResult(ctx, 'email', acc, m, r);
    }
  }
}

/** Один тик. За тик с одного номера/ящика уходит не больше одного сообщения. */
export async function runSendTick(partial: Partial<SendDeps> = {}): Promise<TickStats> {
  const deps: SendDeps = { ...defaultSendDeps(), ...partial };
  const owners = deps.onlyOwners;
  const now = deps.now();
  const ctx: Ctx = { deps, now, day: usageDay(now), stats: { sent: 0, failed: 0, skipped: 0, requeued: 0 }, campaigns: new Map() };

  // 0. Ответы клиентов из кабинета (личные: без окна отправки и лимитов).
  await sendReplies(deps, ctx.stats, ctx.day).catch((e) => console.error('[send-tick] replies', e instanceof Error ? e.message : e));

  // 1. Ящики, ждущие проверки.
  for (const id of await verifyingEmailIds(owners)) {
    await deps.verifyEmail(id).catch((e) => console.error('[send-tick] verifyEmail', id, e));
  }

  // 2. Кампании, готовые к старту (и прерванные посреди материализации).
  const staleIso = iso(new Date(now.getTime() - STALE_MATERIALIZE_MS));
  for (const id of await campaignsToMaterialize(iso(now), staleIso, owners)) {
    await materializeCampaign(id, { now: deps.now, rnd: deps.rnd }).catch((e) => console.error('[send-tick] materialize', id, e));
  }

  // 3. Зависшие sending (сбой воркера) → pending.
  await rpc<number>('release_stuck_messages', { p_owners: owners ?? null });

  // 3b. Отменённые кампании: ожидающие сообщения не должны остаться pending.
  await rpc<number>('skip_cancelled_messages', { p_owners: owners ?? null });

  // 4. Отправка по клиентам.
  const running = await runningCampaigns(owners);
  const byOwner = new Map<string, CampaignRow[]>();
  for (const c of running) {
    ctx.campaigns.set(c.id, c);
    if (!c.materialized_at) continue;
    byOwner.set(c.owner_id, [...(byOwner.get(c.owner_id) ?? []), c]);
  }
  for (const [owner, list] of byOwner) {
    await sendForOwner(ctx, owner, list).catch((e) => console.error('[send-tick] owner', owner, e));
  }

  // 5. Кампании без pending/sending → done.
  await rpc<number>('finish_done_campaigns', { p_owners: owners ?? null });
  return ctx.stats;
}
