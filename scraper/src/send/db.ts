// Доступ движка отправки к базе (service_role).
import { adminDb } from '../db';

type Res<T> = { data: T; error: { message: string; code?: string } | null };

export function check<T>(r: Res<T>, what: string): T {
  if (r.error) {
    const e = new Error(`db ${what}: ${r.error.message}`) as Error & { code?: string };
    e.code = r.error.code;
    throw e;
  }
  return r.data;
}

export const sdb = adminDb;

export interface CampaignRow {
  id: string;
  owner_id: string;
  name: string;
  channel: 'whatsapp' | 'email' | 'both';
  both_mode: 'both' | 'wa_first';
  search_ids: string[];
  lead_filters: Record<string, unknown>;
  wa_template: string | null;
  email_subject: string | null;
  email_template: string | null;
  country: string;
  days: number[];
  hour_from: number;
  hour_to: number;
  wa_delay_min: number;
  wa_delay_max: number;
  email_delay_min: number;
  email_delay_max: number;
  start_at: string | null;
  status: string;
  started_at: string | null;
  materialized_at: string | null;
  note: string | null;
}

export const CAMPAIGN_COLS =
  'id, owner_id, name, channel, both_mode, search_ids, lead_filters, wa_template, email_subject, email_template, country, days, hour_from, hour_to, wa_delay_min, wa_delay_max, email_delay_min, email_delay_max, start_at, status, started_at, materialized_at, note';

export interface MessageRow {
  id: string;
  campaign_id: string;
  owner_id: string;
  lead_id: string;
  channel: 'whatsapp' | 'email';
  to_address: string;
  subject: string | null;
  body: string;
  status: string;
  wa_account_id: string | null;
  email_account_id: string | null;
  unsubscribe_token: string | null;
  attempts?: number;
}

export interface ProfileRow {
  id: string;
  role: string;
  is_blocked: boolean;
  access_until: string | null;
  max_messages_day: number;
}

export interface WaAccountRow {
  id: string;
  owner_id: string;
  instance_name: string | null;
  phone: string | null;
  status: string;
  daily_limit: number;
  connected_at: string | null;
  warmup_started_at: string | null;
  created_at: string;
  next_send_at: string | null;
  paused_until: string | null;
  consecutive_errors: number;
}

export interface SendEmailAccountRow {
  id: string;
  owner_id: string;
  from_name: string;
  from_email: string;
  smtp_host: string;
  smtp_port: number;
  smtp_secure: boolean;
  smtp_user: string;
  smtp_password_enc: string;
  status: string;
  daily_limit: number;
  next_send_at: string | null;
  paused_until: string | null;
  consecutive_errors: number;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const withOwners = (q: any, owners?: string[], col = 'owner_id'): any => (owners ? q.in(col, owners) : q);

export async function campaignsToMaterialize(nowIso: string, staleIso: string, owners?: string[]): Promise<string[]> {
  const due = check(
    await withOwners(sdb().from('campaigns').select('id, start_at').eq('status', 'scheduled'), owners),
    'due campaigns',
  ) as { id: string; start_at: string | null }[];
  const stuck = check(
    await withOwners(
      sdb().from('campaigns').select('id').eq('status', 'running').is('materialized_at', null).lt('started_at', staleIso),
      owners,
    ),
    'stuck campaigns',
  ) as { id: string }[];
  return [
    ...due.filter((c) => !c.start_at || new Date(c.start_at).getTime() <= new Date(nowIso).getTime()).map((c) => c.id),
    ...stuck.map((c) => c.id),
  ];
}

export async function loadCampaign(id: string): Promise<CampaignRow | null> {
  return check(await sdb().from('campaigns').select(CAMPAIGN_COLS).eq('id', id).maybeSingle(), 'loadCampaign') as CampaignRow | null;
}

export async function runningCampaigns(owners?: string[]): Promise<CampaignRow[]> {
  return check(
    await withOwners(sdb().from('campaigns').select(CAMPAIGN_COLS).eq('status', 'running').order('created_at'), owners),
    'running campaigns',
  ) as CampaignRow[];
}

export async function loadProfile(id: string): Promise<ProfileRow | null> {
  return check(
    await sdb().from('profiles').select('id, role, is_blocked, access_until, max_messages_day').eq('id', id).maybeSingle(),
    'profile',
  ) as ProfileRow | null;
}

export async function verifyingEmailIds(owners?: string[]): Promise<string[]> {
  const rows = check(
    await withOwners(sdb().from('email_accounts').select('id').eq('status', 'verifying'), owners),
    'verifying',
  ) as { id: string }[];
  return rows.map((r) => r.id);
}

export async function ownerWaAccounts(owner: string): Promise<WaAccountRow[]> {
  return check(
    await sdb()
      .from('wa_accounts')
      .select('id, owner_id, instance_name, phone, status, daily_limit, connected_at, warmup_started_at, created_at, next_send_at, paused_until, consecutive_errors')
      .eq('owner_id', owner)
      .eq('status', 'connected')
      .eq('delete_requested', false)
      .order('created_at'),
    'wa accounts',
  ) as WaAccountRow[];
}

export async function ownerEmailAccounts(owner: string): Promise<SendEmailAccountRow[]> {
  return check(
    await sdb()
      .from('email_accounts')
      .select('id, owner_id, from_name, from_email, smtp_host, smtp_port, smtp_secure, smtp_user, smtp_password_enc, status, daily_limit, next_send_at, paused_until, consecutive_errors')
      .eq('owner_id', owner)
      .eq('status', 'ok')
      .order('created_at'),
    'email accounts',
  ) as SendEmailAccountRow[];
}

export async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  return check(await sdb().rpc(fn, args), fn) as T;
}

/** Обновить сообщение, только если оно всё ещё в статусе from (защита от гонок). */
export async function updateMessage(id: string, from: string, patch: Record<string, unknown>): Promise<void> {
  check(await sdb().from('campaign_messages').update(patch).eq('id', id).eq('status', from), 'update message');
}

export async function updateAccount(table: 'wa_accounts' | 'email_accounts', id: string, patch: Record<string, unknown>): Promise<void> {
  check(await sdb().from(table).update(patch).eq('id', id), 'update account');
}
