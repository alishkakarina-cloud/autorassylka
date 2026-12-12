// Материализация кампании: по лидам клиента создаются сообщения (текст уже подставлен) в campaign_messages.
import { randomBytes } from 'node:crypto';
import { renderTemplate, validateTemplate } from './template';
import { check, loadCampaign, sdb, type CampaignRow } from './db';

const PAGE = 1000;
const CHUNK = 500;
/** Кампания running без materialized_at дольше этого — материализация прервалась, повторяем. */
export const STALE_MATERIALIZE_MS = 10 * 60_000;

export interface MaterializeDeps {
  now: () => Date;
  rnd: () => number;
}

const defaults: MaterializeDeps = { now: () => new Date(), rnd: Math.random };

interface LeadRow {
  lead_id: string;
  name: string | null;
  city: string | null;
  category: string | null;
  phone: string | null;
  phone_is_mobile: boolean | null;
  email: string | null;
  ai_hook: string | null;
}

export function normalizePhone(p: string | null | undefined): string | null {
  if (!p) return null;
  const digits = p.replace(/\D/g, '');
  return digits ? `+${digits}` : null;
}

export function normalizeEmail(e: string | null | undefined): string | null {
  const v = e?.trim().toLowerCase();
  return v ? v : null;
}

/** Куда писать лиду (как lib/campaign.ts leadAddresses). wa_first: почта — только тем, у кого нет мобильного. */
export function leadAddresses(
  l: { phone: string | null; phone_is_mobile: boolean | null; email: string | null },
  channel: string,
  bothMode: string,
): { wa: string | null; email: string | null } {
  // «Мобильный» без самого номера — считаем, что мобильного нет (иначе wa_first оставил бы лида без писем).
  const isMobile = l.phone_is_mobile === true && normalizePhone(l.phone) !== null;
  const wa = (channel === 'whatsapp' || channel === 'both') && isMobile ? normalizePhone(l.phone) : null;
  let email = channel === 'email' || channel === 'both' ? normalizeEmail(l.email) : null;
  if (channel === 'both' && bothMode === 'wa_first' && isMobile) email = null;
  return { wa, email };
}

// Фильтры лидов кампании — те же, что в lib/campaign.ts applyRecipientFilters.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function applyFilters(q: any, searchIds: string[], f: Record<string, unknown>): any {
  if (searchIds.length) q = q.in('search_id', searchIds);
  const has = (col: string, v: unknown) => {
    if (v === true) q = q.not(col, 'is', null);
    else if (v === false) q = q.is(col, null);
  };
  has('phone', f.hasPhone);
  has('email', f.hasEmail);
  has('website', f.hasWebsite);
  has('instagram', f.hasInstagram);
  if (f.hasWhatsapp === true) q = q.eq('phone_is_mobile', true);
  else if (f.hasWhatsapp === false) q = q.or('phone_is_mobile.is.null,phone_is_mobile.eq.false');
  if (typeof f.ratingMin === 'number') q = q.gte('rating', f.ratingMin);
  if (typeof f.ratingMax === 'number') q = q.lte('rating', f.ratingMax);
  if (typeof f.reviewsMin === 'number') q = q.gte('reviews_count', f.reviewsMin);
  if (typeof f.reviewsMax === 'number') q = q.lte('reviews_count', f.reviewsMax);
  if (typeof f.minAiScore === 'number') q = q.gte('ai_score', f.minAiScore);
  return q;
}

/** Статусы, при которых человеку уже написали или вот-вот напишут в другой кампании. */
const CONTACTED_STATUSES = ['sent', 'sending', 'pending'];

async function loadLeads(c: CampaignRow): Promise<{ leads: LeadRow[]; contactedAddrs: Set<string> }> {
  const out: LeadRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const q = applyFilters(
      sdb().from('my_leads').select('lead_id, name, city, category, phone, phone_is_mobile, email, ai_hook').eq('owner_id', c.owner_id),
      c.search_ids ?? [],
      c.lead_filters ?? {},
    );
    const rows = check(await q.order('lead_id').range(from, from + PAGE - 1), 'leads') as LeadRow[];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  const contactedAddrs = new Set<string>();
  if (!(c.lead_filters as { notContacted?: boolean })?.notContacted) return { leads: out, contactedAddrs };
  // «Только тем, кому ещё не писали»: исключаем и по лиду, и по самому номеру/почте —
  // в том числе тех, кто стоит в очереди другой кампании (отправлено, отправляется, ждёт).
  const contacted = new Set<string>();
  for (let from = 0; ; from += PAGE) {
    const rows = check(
      await sdb()
        .from('campaign_messages')
        .select('lead_id, channel, to_address')
        .eq('owner_id', c.owner_id)
        .neq('campaign_id', c.id)
        .in('status', CONTACTED_STATUSES)
        .order('id')
        .range(from, from + PAGE - 1),
      'contacted',
    ) as { lead_id: string; channel: string; to_address: string }[];
    for (const r of rows) {
      contacted.add(r.lead_id);
      contactedAddrs.add(`${r.channel}|${r.to_address}`);
    }
    if (rows.length < PAGE) break;
  }
  return { leads: out.filter((l) => !contacted.has(l.lead_id)), contactedAddrs };
}

/** Адреса, по которым у кампании уже есть сообщения (повторная материализация). */
async function existingAddresses(campaignId: string): Promise<Set<string>> {
  const out = new Set<string>();
  for (let from = 0; ; from += PAGE) {
    const rows = check(
      await sdb()
        .from('campaign_messages')
        .select('channel, to_address, lead_id')
        .eq('campaign_id', campaignId)
        .order('id')
        .range(from, from + PAGE - 1),
      'existing addresses',
    ) as { channel: string; to_address: string }[];
    rows.forEach((r) => out.add(`${r.channel}|${r.to_address}`));
    if (rows.length < PAGE) break;
  }
  return out;
}

function templateError(c: CampaignRow): string | null {
  const list: [string | null, boolean][] = [
    [c.wa_template, c.channel !== 'email'],
    [c.email_subject, c.channel !== 'whatsapp'],
    [c.email_template, c.channel !== 'whatsapp'],
  ];
  for (const [tpl, used] of list) {
    if (!used) continue;
    if (!tpl?.trim()) return 'Пустой шаблон';
    const v = validateTemplate(tpl);
    if (!v.ok) return v.error;
  }
  return null;
}

export type MaterializeResult = { started: boolean; total: number; reason?: string };

/**
 * Для кампании scheduled с наступившим start_at: перевести в running (условным UPDATE, чтобы повтор не стартовал
 * её дважды), затем вставить сообщения (on conflict do nothing), total и materialized_at.
 * Для running без materialized_at старше 10 минут (сбой посреди вставки) — повторить вставку.
 */
export async function materializeCampaign(id: string, deps: MaterializeDeps = defaults): Promise<MaterializeResult> {
  const now = deps.now();
  const c = await loadCampaign(id);
  if (!c) return { started: false, total: 0, reason: 'not found' };

  if (c.status === 'scheduled') {
    if (c.start_at && new Date(c.start_at).getTime() > now.getTime()) return { started: false, total: 0, reason: 'not yet' };
    const err = templateError(c);
    if (err) {
      check(
        await sdb().from('campaigns').update({ status: 'paused', note: `Ошибка в шаблоне: ${err}` }).eq('id', id).eq('status', 'scheduled'),
        'pause bad template',
      );
      return { started: false, total: 0, reason: err };
    }
    const flipped = check(
      await sdb()
        .from('campaigns')
        .update({ status: 'running', started_at: now.toISOString(), materialized_at: null })
        .eq('id', id)
        .eq('status', 'scheduled')
        .select('id'),
      'flip running',
    ) as { id: string }[];
    if (!flipped.length) return { started: false, total: 0, reason: 'already started' };
  } else if (
    !(
      c.status === 'running' &&
      !c.materialized_at &&
      c.started_at &&
      new Date(c.started_at).getTime() < now.getTime() - STALE_MATERIALIZE_MS
    )
  ) {
    return { started: false, total: 0, reason: `status ${c.status}` };
  }

  const { leads, contactedAddrs } = await loadLeads(c);
  // Один адрес — одно сообщение в кампании по каналу (у разных лидов бывает общий номер/почта);
  // адреса, которым уже писали в других кампаниях, тоже считаются занятыми.
  const seen = await existingAddresses(c.id);
  for (const k of contactedAddrs) seen.add(k);
  const fresh = (channel: string, addr: string) => {
    const k = `${channel}|${addr}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  };
  const rows: Record<string, unknown>[] = [];
  for (const l of leads) {
    const vars = { название: l.name ?? '', город: l.city ?? '', категория: l.category ?? '', зацепка: l.ai_hook ?? '' };
    const a = leadAddresses(l, c.channel, c.both_mode);
    if (a.wa && !fresh('whatsapp', a.wa)) a.wa = null;
    if (a.email && !fresh('email', a.email)) a.email = null;
    if (a.wa) {
      rows.push({
        campaign_id: c.id,
        owner_id: c.owner_id,
        lead_id: l.lead_id,
        channel: 'whatsapp',
        to_address: a.wa,
        body: renderTemplate(c.wa_template ?? '', vars, deps.rnd),
      });
    }
    if (a.email) {
      rows.push({
        campaign_id: c.id,
        owner_id: c.owner_id,
        lead_id: l.lead_id,
        channel: 'email',
        to_address: a.email,
        subject: renderTemplate(c.email_subject ?? '', vars, deps.rnd),
        body: renderTemplate(c.email_template ?? '', vars, deps.rnd),
        unsubscribe_token: randomBytes(32).toString('hex'),
      });
    }
  }
  for (let i = 0; i < rows.length; i += CHUNK) {
    check(
      await sdb()
        .from('campaign_messages')
        .upsert(rows.slice(i, i + CHUNK), { onConflict: 'campaign_id,lead_id,channel', ignoreDuplicates: true }),
      'insert messages',
    );
  }
  const { count, error } = await sdb()
    .from('campaign_messages')
    .select('id', { count: 'exact', head: true })
    .eq('campaign_id', c.id);
  if (error) throw new Error(`db count messages: ${error.message}`);
  check(
    await sdb().from('campaigns').update({ total: count ?? 0, materialized_at: new Date().toISOString() }).eq('id', c.id),
    'set total',
  );
  return { started: true, total: count ?? 0 };
}
