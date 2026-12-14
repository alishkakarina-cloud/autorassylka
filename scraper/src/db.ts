// Доступ сборщика к базе (service_role, только на сервере).
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Place, SearchFilters } from './types';

let client: SupabaseClient | null = null;
function db(): SupabaseClient {
  if (!client) {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY не заданы');
    client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  return client;
}

function check<T>(r: { data: T; error: { message: string; code?: string } | null }, what: string): T {
  if (r.error) {
    const e = new Error(`db ${what}: ${r.error.message}`) as Error & { code?: string };
    e.code = r.error.code;
    throw e;
  }
  return r.data;
}

const chunks = <T>(a: T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n));
  return out;
};

// ---------- searches ----------

export interface SearchRow {
  id: string;
  owner_id: string;
  niche: string;
  country: string;
  city: string;
  sources: string[];
  filters: SearchFilters;
  max_leads: number;
  status: string;
  cancel_requested: boolean;
  offer?: string | null;
}

export async function loadSearch(id: string): Promise<SearchRow | null> {
  const data = check(
    await db()
      .from('searches')
      .select('id, owner_id, niche, country, city, sources, filters, max_leads, status, cancel_requested, offer')
      .eq('id', id)
      .maybeSingle(),
    'loadSearch',
  );
  return (data as SearchRow | null) ?? null;
}

export async function saveAiQueries(id: string, queries: string[]): Promise<void> {
  check(await db().from('searches').update({ ai_queries: queries }).eq('id', id), 'aiQueries');
}

/** Пора остановиться: клиент отменил или поиск уже не running (закрыт снаружи как зависший и т.п.). */
export async function isCancelRequested(id: string): Promise<boolean> {
  const data = check(
    await db().from('searches').select('cancel_requested, status').eq('id', id).maybeSingle(),
    'cancel',
  ) as { cancel_requested: boolean; status: string } | null;
  return !data || data.cancel_requested || data.status !== 'running';
}

export async function updateProgress(id: string, p: { found_count: number; added_count: number }): Promise<void> {
  check(
    await db().from('searches').update({ ...p, heartbeat_at: new Date().toISOString() }).eq('id', id).eq('status', 'running'),
    'progress',
  );
}

/** Сигнал «сборщик жив»: n8n считает зависшим поиск без heartbeat дольше 10 минут. */
export async function touchHeartbeat(id: string): Promise<void> {
  check(
    await db().from('searches').update({ heartbeat_at: new Date().toISOString() }).eq('id', id).eq('status', 'running'),
    'heartbeat',
  );
}

/** При старте процесса: всё, что числилось running, прервано перезапуском (процесс один). */
export async function failRunningSearches(message: string): Promise<number> {
  const data = check(
    await db()
      .from('searches')
      .update({ status: 'failed', error: message, finished_at: new Date().toISOString() })
      .eq('status', 'running')
      .select('id'),
    'failRunning',
  ) as { id: string }[] | null;
  return data?.length ?? 0;
}

export async function finishSearch(
  id: string,
  r: { status: string; found_count: number; added_count: number; note: string | null; error: string | null; finished_at: string },
): Promise<void> {
  // Только из running: если поиск уже закрыт снаружи (зависший → failed), не перетираем.
  check(await db().from('searches').update(r).eq('id', id).eq('status', 'running'), 'finish');
}

// ---------- businesses ----------

export interface BusinessRow {
  id: string;
  name: string;
  category: string | null;
  address: string | null;
  city: string | null;
  country: string;
  lat: number | null;
  lng: number | null;
  phone: string | null;
  phone_is_mobile: boolean;
  email: string | null;
  website: string | null;
  website_domain: string | null;
  instagram: string | null;
  instagram_followers: number | null;
  rating: number | null;
  reviews_count: number | null;
  sources: string[];
  google_place_id: string | null;
  dgis_id: string | null;
  source_urls: Record<string, string>;
  scraped_at: string;
  enriched_at: string | null;
  instagram_enriched_at: string | null;
  ai_researched_at?: string | null;
  ai_score?: number | null;
  ai_summary?: unknown;
  ai_hook?: string | null;
  ai_error?: string | null;
}

const COLS =
  'id, name, category, address, city, country, lat, lng, phone, phone_is_mobile, email, website, website_domain, instagram, instagram_followers, rating, reviews_count, sources, google_place_id, dgis_id, source_urls, scraped_at, enriched_at, instagram_enriched_at';

export function rowToPlace(r: BusinessRow): Place {
  return {
    name: r.name,
    category: r.category,
    address: r.address,
    city: r.city,
    country: r.country,
    lat: r.lat,
    lng: r.lng,
    phone: r.phone,
    phoneIsMobile: r.phone_is_mobile,
    email: r.email,
    website: r.website,
    websiteDomain: r.website_domain,
    instagram: r.instagram,
    instagramFollowers: r.instagram_followers,
    rating: r.rating === null ? null : Number(r.rating),
    reviewsCount: r.reviews_count,
    sources: r.sources ?? [],
    googlePlaceId: r.google_place_id,
    dgisId: r.dgis_id,
    sourceUrls: r.source_urls ?? {},
  };
}

type NewRow = Omit<BusinessRow, 'id' | 'scraped_at' | 'enriched_at' | 'instagram_enriched_at'>;

function placeToRow(p: Place): NewRow {
  return {
    name: p.name,
    category: p.category,
    address: p.address,
    city: p.city,
    country: p.country,
    lat: p.lat,
    lng: p.lng,
    phone: p.phone,
    phone_is_mobile: p.phone ? p.phoneIsMobile : false,
    email: p.email,
    website: p.website,
    website_domain: p.websiteDomain,
    instagram: p.instagram,
    instagram_followers: p.instagramFollowers,
    rating: p.rating,
    reviews_count: p.reviewsCount,
    sources: [...new Set(p.sources)],
    google_place_id: p.googlePlaceId,
    dgis_id: p.dgisId,
    source_urls: p.sourceUrls ?? {},
  };
}

const FILL: (keyof NewRow)[] = [
  'category', 'address', 'city', 'lat', 'lng', 'email', 'website', 'website_domain', 'instagram',
  'instagram_followers', 'rating', 'reviews_count', 'google_place_id', 'dgis_id',
];

interface Entry {
  row: NewRow & { id?: string; scraped_at?: string; enriched_at?: string | null; instagram_enriched_at?: string | null };
  isNew: boolean;
  dirty: boolean;
}

/** Дополняет запись: пустые поля, объединение источников и ссылок. Не трогает чужие уже занятые id мест. */
function mergeInto(e: Entry, p: NewRow, taken: (col: 'google_place_id' | 'dgis_id', v: string) => boolean) {
  const r = e.row as unknown as Record<string, unknown>;
  const before = JSON.stringify(e.row);
  for (const k of FILL) {
    const v = p[k];
    if ((r[k] === null || r[k] === undefined || r[k] === '') && v !== null && v !== undefined && v !== '') {
      if ((k === 'google_place_id' || k === 'dgis_id') && taken(k, v as string)) continue;
      r[k] = v;
    }
  }
  if (!e.row.phone && p.phone) {
    e.row.phone = p.phone;
    e.row.phone_is_mobile = p.phone_is_mobile;
  }
  e.row.sources = [...new Set([...(e.row.sources ?? []), ...p.sources])];
  e.row.source_urls = { ...(e.row.source_urls ?? {}), ...p.source_urls };
  if (JSON.stringify(e.row) !== before) e.dirty = true;
}

async function selectIn(col: string, vals: string[]): Promise<BusinessRow[]> {
  const out: BusinessRow[] = [];
  for (const part of chunks([...new Set(vals)], 100)) {
    out.push(...(check(await db().from('businesses').select(COLS).in(col, part), 'select ' + col) as BusinessRow[]));
  }
  return out;
}

const isUnique = (e: unknown) => (e as { code?: string })?.code === '23505';

/**
 * Записывает места в справочник пачкой. Совпадение: google_place_id / dgis_id, затем phone, затем website_domain,
 * иначе вставка. Возвращает id организаций в порядке входа.
 */
export async function upsertBusinesses(places: Place[]): Promise<string[]> {
  if (!places.length) return [];
  const rows = places.map(placeToRow);
  const existing = new Map<string, BusinessRow>();
  const add = (list: BusinessRow[]) => list.forEach((r) => existing.set(r.id, r));
  add(await selectIn('google_place_id', rows.map((r) => r.google_place_id).filter((v): v is string => !!v)));
  add(await selectIn('dgis_id', rows.map((r) => r.dgis_id).filter((v): v is string => !!v)));
  add(await selectIn('phone', rows.map((r) => r.phone).filter((v): v is string => !!v)));
  add(await selectIn('website_domain', rows.map((r) => r.website_domain).filter((v): v is string => !!v)));

  const idx = { gid: new Map<string, Entry>(), did: new Map<string, Entry>(), phone: new Map<string, Entry[]>(), dom: new Map<string, Entry[]>() };
  const push = (m: Map<string, Entry[]>, k: string, e: Entry) => {
    const list = m.get(k) ?? [];
    if (!list.includes(e)) list.push(e);
    m.set(k, list);
  };
  const index = (e: Entry) => {
    if (e.row.google_place_id && !idx.gid.has(e.row.google_place_id)) idx.gid.set(e.row.google_place_id, e);
    if (e.row.dgis_id && !idx.did.has(e.row.dgis_id)) idx.did.set(e.row.dgis_id, e);
    if (e.row.phone) push(idx.phone, e.row.phone, e);
    if (e.row.website_domain) push(idx.dom, e.row.website_domain, e);
  };
  // По телефону/домену не сливаем, если у обеих сторон есть разные id места в одной колонке — это разные карточки.
  const compatible = (e: Entry, r: NewRow) =>
    !(e.row.google_place_id && r.google_place_id && e.row.google_place_id !== r.google_place_id) &&
    !(e.row.dgis_id && r.dgis_id && e.row.dgis_id !== r.dgis_id);
  const byContact = (m: Map<string, Entry[]>, k: string | null, r: NewRow) =>
    (k && m.get(k)?.find((e) => compatible(e, r))) || null;
  // Старые записи — по возрастанию scraped_at, чтобы при совпадении телефона выигрывала первая.
  [...existing.values()]
    .sort((a, b) => a.scraped_at.localeCompare(b.scraped_at))
    .forEach((r) => index({ row: { ...r }, isNew: false, dirty: false }));

  const entryOf: Entry[] = [];
  for (const r of rows) {
    const m =
      (r.google_place_id && idx.gid.get(r.google_place_id)) ||
      (r.dgis_id && idx.did.get(r.dgis_id)) ||
      byContact(idx.phone, r.phone, r) ||
      byContact(idx.dom, r.website_domain, r) ||
      null;
    if (m) {
      mergeInto(m, r, (col, v) => {
        const other = (col === 'google_place_id' ? idx.gid : idx.did).get(v);
        return !!other && other !== m;
      });
      index(m);
      entryOf.push(m);
    } else {
      const e: Entry = { row: { ...r }, isNew: true, dirty: true };
      index(e);
      entryOf.push(e);
    }
  }

  const now = new Date().toISOString();
  const unique = [...new Set(entryOf)];
  const inserts = unique.filter((e) => e.isNew);
  const updates = unique.filter((e) => !e.isNew && e.dirty);

  for (const part of chunks(inserts, 100)) {
    const res = await db()
      .from('businesses')
      .insert(part.map((e) => ({ ...e.row, scraped_at: now })))
      .select('id');
    if (!res.error && res.data && res.data.length === part.length) {
      res.data.forEach((d, i) => (part[i].row.id = (d as { id: string }).id));
      continue;
    }
    if (res.error && !isUnique(res.error)) check(res, 'insert businesses');
    // Гонка с параллельным поиском: по одной, при конфликте — перечитать и дополнить.
    for (const e of part) await insertOne(e, now);
  }

  for (const part of chunks(updates, 100)) {
    const payload = part.map((e) => ({ ...e.row, scraped_at: now }));
    const res = await db().from('businesses').upsert(payload, { onConflict: 'id' });
    if (!res.error) continue;
    if (!isUnique(res.error)) check(res, 'update businesses');
    for (const e of part) await updateOne(e, now);
  }

  return entryOf.map((e) => e.row.id!);
}

async function insertOne(e: Entry, now: string): Promise<void> {
  const res = await db().from('businesses').insert({ ...e.row, scraped_at: now }).select('id').single();
  if (!res.error) {
    e.row.id = (res.data as { id: string }).id;
    return;
  }
  if (!isUnique(res.error)) check(res, 'insert business');
  const found = [
    ...(e.row.google_place_id ? await selectIn('google_place_id', [e.row.google_place_id]) : []),
    ...(e.row.dgis_id ? await selectIn('dgis_id', [e.row.dgis_id]) : []),
  ][0];
  if (!found) check(res, 'insert business');
  const target: Entry = { row: { ...found }, isNew: false, dirty: false };
  mergeInto(target, e.row, () => true);
  e.row = target.row;
  e.isNew = false;
  if (target.dirty) await updateOne(e, now);
}

async function updateOne(e: Entry, now: string): Promise<void> {
  const { id, ...rest } = e.row;
  let res = await db().from('businesses').update({ ...rest, scraped_at: now }).eq('id', id!);
  if (res.error && isUnique(res.error)) {
    // id места уже принадлежит другой записи — оставляем прежние значения этих полей.
    const { google_place_id: _g, dgis_id: _d, ...safe } = rest;
    res = await db().from('businesses').update({ ...safe, scraped_at: now }).eq('id', id!);
  }
  check(res, 'update business');
}

export async function loadBusinesses(ids: string[]): Promise<BusinessRow[]> {
  const byId = new Map<string, BusinessRow>();
  for (const r of await selectIn('id', ids)) byId.set(r.id, r);
  return ids.map((id) => byId.get(id)).filter((r): r is BusinessRow => !!r);
}

export async function updateBusiness(id: string, patch: Partial<Omit<BusinessRow, 'id'>>): Promise<void> {
  check(await db().from('businesses').update(patch).eq('id', id), 'update business');
}

// ---------- cache ----------

export interface CacheEntry {
  businessIds: string[];
  scrapedAt: string;
  collectLimit: number;
}

export async function getCache(country: string, cityNorm: string, nicheNorm: string, source: string): Promise<CacheEntry | null> {
  const data = check(
    await db()
      .from('search_cache')
      .select('business_ids, scraped_at, collect_limit')
      .eq('country', country)
      .eq('city_norm', cityNorm)
      .eq('niche_norm', nicheNorm)
      .eq('source', source)
      .maybeSingle(),
    'getCache',
  ) as { business_ids: string[]; scraped_at: string; collect_limit: number } | null;
  return data ? { businessIds: data.business_ids, scrapedAt: data.scraped_at, collectLimit: data.collect_limit } : null;
}

export async function putCache(
  country: string,
  cityNorm: string,
  nicheNorm: string,
  source: string,
  businessIds: string[],
  collectLimit: number,
): Promise<void> {
  check(
    await db().from('search_cache').upsert(
      {
        country,
        city_norm: cityNorm,
        niche_norm: nicheNorm,
        source,
        business_ids: businessIds,
        collect_limit: collectLimit,
        scraped_at: new Date().toISOString(),
      },
      { onConflict: 'country,city_norm,niche_norm,source' },
    ),
    'putCache',
  );
}

// ---------- leads ----------

export async function quotaLeft(ownerId: string): Promise<number> {
  return Number(check(await db().rpc('lead_quota_left', { p_owner: ownerId }), 'quota') ?? 0);
}

export async function existingLeadBusinessIds(ownerId: string, businessIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const part of chunks(businessIds, 100)) {
    const data = check(
      await db().from('leads').select('business_id').eq('owner_id', ownerId).in('business_id', part),
      'existing leads',
    ) as { business_id: string }[];
    data.forEach((d) => out.add(d.business_id));
  }
  return out;
}

/** on conflict do nothing; возвращает число реально добавленных лидов. */
export async function insertLeads(ownerId: string, searchId: string, businessIds: string[]): Promise<number> {
  if (!businessIds.length) return 0;
  const created_at = new Date().toISOString();
  const data = check(
    await db()
      .from('leads')
      .upsert(
        businessIds.map((business_id) => ({ owner_id: ownerId, business_id, search_id: searchId, status: 'new', created_at })),
        { onConflict: 'owner_id,business_id', ignoreDuplicates: true },
      )
      .select('id'),
    'insert leads',
  ) as { id: string }[] | null;
  return data?.length ?? 0;
}

// ---------- email_accounts ----------

export interface EmailAccountRow {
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
}

export async function loadEmailAccount(id: string): Promise<EmailAccountRow | null> {
  const data = check(
    await db()
      .from('email_accounts')
      .select('id, owner_id, from_name, from_email, smtp_host, smtp_port, smtp_secure, smtp_user, smtp_password_enc, status')
      .eq('id', id)
      .maybeSingle(),
    'loadEmailAccount',
  );
  return (data as EmailAccountRow | null) ?? null;
}

/** Результат проверки: только из verifying (если ящик удалён или уже обработан — не трогаем). */
export async function saveEmailVerifyResult(id: string, patch: Record<string, unknown>): Promise<void> {
  check(await db().from('email_accounts').update(patch).eq('id', id).eq('status', 'verifying'), 'saveEmailVerify');
}

/** Клиент service_role для модулей отправки (scraper/src/send/db.ts). */
export function adminDb(): SupabaseClient {
  return db();
}
