// Тик движка отправки: раз в минуту (n8n → POST /jobs/send-tick).
import { decryptSecret } from '../secret';
import { inSendWindow, nextDelaySeconds } from './schedule';
import { warmupLimit } from './limits';
import { sendWhatsApp as sendWhatsAppDefault, type SendResult } from './whatsapp';
import { sendEmail as sendEmailDefault, verifyEmailAccount, type EmailSendResult, type OutgoingEmail, type SendEmailAccount } from './email';
import { materializeCampaign, STALE_MATERIALIZE_MS } from './materialize';
import {
  campaignsToMaterialize,
  loadProfile,
  ownerEmailAccounts,
  ownerWaAccounts,
  rpc,
  runningCampaigns,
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
const STOPPED = 'В стоп-листе';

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

function delayFor(ctx: Ctx, kind: Kind, campaignId: string): Date {
  const c = ctx.campaigns.get(campaignId);
  const [min, max] = kind === 'wa' ? [c?.wa_delay_min ?? 60, c?.wa_delay_max ?? 180] : [c?.email_delay_min ?? 60, c?.email_delay_max ?? 120];
  return new Date(ctx.now.getTime() + nextDelaySeconds(min, max, ctx.deps.rnd) * 1000);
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
    await rpc<boolean>('mark_message_sent', { p_message: m.id, p_day: ctx.day, p_next_send_at: iso(delayFor(ctx, kind, m.campaign_id)) });
    ctx.stats.sent++;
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
      await updateMessage(m.id, 'sending', { status: 'pending', claimed_at: null, [accountCol]: null });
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
      await updateMessage(m.id, 'sending', { status: 'failed', error: r.message });
      const errors = acc.consecutive_errors + 1;
      const patch: Record<string, unknown> = { next_send_at: iso(delayFor(ctx, kind, m.campaign_id)), last_error: r.message };
      if (errors >= 3) {
        patch.paused_until = iso(new Date(ctx.now.getTime() + HOUR));
        patch.consecutive_errors = 0;
        patch.last_error = `Пауза на 1 час после 3 ошибок подряд: ${r.message}`;
      } else {
        patch.consecutive_errors = errors;
      }
      await updateAccount(table, acc.id, patch);
      ctx.stats.failed++;
    }
  }
}

async function sendForOwner(ctx: Ctx, owner: string, campaigns: CampaignRow[]): Promise<void> {
  const profile = await loadProfile(owner);
  if (!profile || accessState(profile, ctx.now) !== 'ok') return;
  await rpc<number>('skip_stopped_messages', { p_owner: owner });

  const open = campaigns.filter((c) => inSendWindow(ctx.now, c));
  if (!open.length) return;
  const waIds = open.filter(usesWa).map((c) => c.id);
  const emailIds = open.filter(usesEmail).map((c) => c.id);

  if (waIds.length) {
    for (const acc of await ownerWaAccounts(owner)) {
      if (!ready(acc, ctx.now)) continue;
      const limit = warmupLimit(new Date(acc.connected_at ?? acc.created_at), acc.daily_limit, ctx.now);
      const m = await claim(ctx, 'whatsapp', acc.id, owner, waIds, limit);
      if (!m || (await stoppedAfterClaim(ctx, 'wa', acc.id, m))) continue;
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
      let password: string;
      try {
        if (!ctx.deps.secretKey) throw new Error('EMAIL_SECRET_KEY не задан');
        password = decryptSecret(acc.smtp_password_enc, ctx.deps.secretKey);
      } catch (e) {
        console.error('[send-tick] decrypt failed', acc.id, e instanceof Error ? e.message : e);
        continue;
      }
      const m = await claim(ctx, 'email', acc.id, owner, emailIds, acc.daily_limit);
      if (!m || (await stoppedAfterClaim(ctx, 'email', acc.id, m))) continue;
      const r = await ctx.deps
        .sendEmail(acc, password, { to: m.to_address, subject: m.subject ?? '', body: m.body, unsubscribeToken: m.unsubscribe_token ?? '' })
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
