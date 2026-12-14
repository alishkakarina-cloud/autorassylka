// Исполнитель поиска: источники (или кэш) → слияние → справочник → обогащение → фильтры → лиды клиента.
import type { Place, RawPlace, SearchFilters, Source } from './types';
import { normalizeName, normalizePhone, toPlace } from './normalize';
import { findPreset, withPreset } from './presets';
import { planQueries, planToPreset, realAsk } from './enrich/planner';
import { mergePlacesIndexed } from './merge';
import { applyFilters } from './filters';
import { orderCandidates } from './order';
import { searchDgis, type DgisSearchOpts } from './sources/dgis';
import { searchGoogle } from './sources/google';
import { enrichFromWebsite } from './enrich/website';
import { createInstagramClient, type InstagramClient } from './enrich/instagram';
import * as db from './db';

export type SourceFn = (opts: DgisSearchOpts) => Promise<RawPlace[]>;

export interface RunDeps {
  sources?: Partial<Record<Source, SourceFn>>;
  enrichWebsite?: typeof enrichFromWebsite;
  /** Фабрика клиента Instagram — один клиент на один поиск. */
  instagramClient?: () => InstagramClient;
  now?: () => Date;
}

export interface RunResult {
  status: 'done' | 'failed' | 'cancelled';
  found: number;
  added: number;
  note: string | null;
  error: string | null;
}

const DAY = 24 * 60 * 60 * 1000;
const FRESH_MS = 30 * DAY;
const CHUNK = 10;
const HEARTBEAT_MS = 30_000;
const PROGRESS_MS = 5_000;
/**
 * Сколько сырых мест собирать с одного источника (потолок 200): при двух источниках ceil(max_leads × 1.2) каждый,
 * при одном max_leads × 2. 2ГИС тратит ~7 с на карточку, поэтому больше — слишком долго.
 */
export const collectLimit = (maxLeads: number, sourceCount = 1) =>
  Math.min(sourceCount >= 2 ? Math.ceil(maxLeads * 1.2) : maxLeads * 2, 200);

export const QUOTA_NOTE = 'Достигнут месячный лимит лидов';
export const CANCEL_NOTE = 'Поиск отменён';
const INTERNAL_ERROR = 'Сбор прерван: внутренняя ошибка сборщика';
const SAFE_PREFIXES = ['2ГИС: ', 'Google Карты: ', 'Доступ клиента закончился', 'Сбор прерван'];
const SOURCE_LABEL: Record<Source, string> = { '2gis': '2ГИС', google: 'Google Карты' };
const SOURCE_DOWN: Record<Source, string> = { '2gis': '2ГИС недоступен', google: 'Google Карты недоступны' };

const isSafe = (m: string) => SAFE_PREFIXES.some((p) => m.startsWith(p));
/** Текст для клиента: только наши сообщения, всё прочее — в лог. */
function safeMessage(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (isSafe(m)) return m;
  console.error('[runner]', e);
  return INTERNAL_ERROR;
}

interface Collected {
  source: Source;
  fresh: Place[] | null; // null — взято из кэша
  cachedIds: string[];
  complete: boolean;
  error: string | null;
}

export async function runSearch(searchId: string, deps: RunDeps = {}): Promise<RunResult> {
  const now = deps.now ?? (() => new Date());

  let found = 0;
  let added = 0;
  const notes: string[] = [];
  let cancelled = false;

  const finish = async (status: RunResult['status'], error: string | null): Promise<RunResult> => {
    const note = notes.length ? notes.join('; ') : null;
    try {
      await db.finishSearch(searchId, {
        status,
        found_count: found,
        added_count: added,
        note,
        error,
        finished_at: now().toISOString(),
      });
    } catch (e) {
      console.error('[runner] finish', e);
    }
    return { status, found, added, note, error };
  };

  try {
    const search = await db.loadSearch(searchId);
    if (!search) throw new Error('Поиск не найден');
    await db.touchHeartbeat(searchId);

    // Месячный лимит исчерпан — не собираем вообще.
    if ((await db.quotaLeft(search.owner_id)) <= 0) {
      notes.push(QUOTA_NOTE);
      return await finish('done', null);
    }

    // Живой счётчик и heartbeat: источники сообщают число собранных мест, запись в БД — не чаще раза в 5 с.
    const live = new Map<Source, number>();
    let liveDirty = false;
    let lastWrite = Date.now();
    let lastBeat = Date.now();
    // Отмена/закрытие снаружи: проверка в БД раз в 10 вызовов shouldStop (≈ раз в 10 мест у источников).
    let stopCalls = 0;
    const shouldStop = async () => {
      if (cancelled) return true;
      if (++stopCalls % CHUNK === 0) cancelled = await db.isCancelRequested(searchId);
      const t = Date.now();
      if (!cancelled && liveDirty && t - lastWrite >= PROGRESS_MS) {
        liveDirty = false;
        lastWrite = lastBeat = t;
        const n = [...live.values()].reduce((a, b) => a + b, 0);
        await db.updateProgress(searchId, { found_count: n, added_count: 0 });
      } else if (!cancelled && t - lastBeat >= HEARTBEAT_MS) {
        lastBeat = t;
        await db.touchHeartbeat(searchId);
      }
      return cancelled;
    };

    const country = search.country.toUpperCase();
    const cityNorm = normalizeName(search.city);
    const nicheNorm = normalizeName(search.niche);
    const filters: SearchFilters = (search.filters ?? {}) as SearchFilters;

    const wanted = (['google', '2gis'] as Source[]).filter((s) => search.sources.includes(s));
    const collectors: Source[] = [];
    for (const s of wanted) {
      if (s === '2gis' && country !== 'KG' && country !== 'KZ') {
        notes.push('2ГИС пропущен: он работает только для Кыргызстана и Казахстана');
        continue;
      }
      collectors.push(s);
    }
    const limit = collectLimit(search.max_leads, collectors.length);
    if (!collectors.length) return await finish('failed', '2ГИС: работает только для Кыргызстана и Казахстана');

    const baseFns: Record<Source, SourceFn> = {
      google: deps.sources?.google ?? (searchGoogle as SourceFn),
      '2gis': deps.sources?.['2gis'] ?? (searchDgis as SourceFn),
    };
    // Готовая ниша (например, «строительные компании (ПТО)»): несколько запросов + отсев лишнего.
    let preset = findPreset(search.niche);
    // Умный поиск: клиент указал предложение — ИИ сам подбирает запросы под любую нишу.
    if (!preset && search.offer && search.offer.trim()) {
      const ask = realAsk();
      const plan = ask ? await planQueries(search.niche, search.offer, search.city, ask) : null;
      if (plan) {
        preset = planToPreset(search.niche, plan);
        await db.saveAiQueries(searchId, preset.queries).catch(() => {});
        console.log(`[search ${searchId}] ИИ-запросы: ${preset.queries.join(' | ')}`);
      }
    }
    const sourceFns: Record<Source, SourceFn> = preset
      ? { google: withPreset(baseFns.google, preset), '2gis': withPreset(baseFns['2gis'], preset, preset.queries2gis ?? preset.queries) }
      : baseFns;

    // 1. Сбор: кэш моложе 30 дней (и не меньше нужного объёма) или живой источник; источники параллельно.
    const collected: Collected[] = await Promise.all(
      collectors.map(async (source): Promise<Collected> => {
        const t0 = Date.now();
        try {
          const cache = await db.getCache(country, cityNorm, nicheNorm, source);
          if (
            cache &&
            now().getTime() - new Date(cache.scrapedAt).getTime() < FRESH_MS &&
            (cache.collectLimit >= limit || cache.businessIds.length >= limit)
          ) {
            console.log(`[search ${searchId}] collect ${source}: кэш, ${cache.businessIds.length} мест, ${Date.now() - t0} мс`);
            return { source, fresh: null, cachedIds: cache.businessIds, complete: true, error: null };
          }
          const raw = await sourceFns[source]({
            niche: search.niche,
            city: search.city,
            country: country as 'KG' | 'KZ',
            limit,
            shouldStop,
            onProgress: (n: number) => {
              live.set(source, n);
              liveDirty = true;
            },
          });
          console.log(`[search ${searchId}] collect ${source}: ${raw.length} мест, ${Math.round((Date.now() - t0) / 1000)} с`);
          return { source, fresh: raw.map((r) => toPlace(r, country)), cachedIds: [], complete: !cancelled, error: null };
        } catch (e) {
          return { source, fresh: [], cachedIds: [], complete: false, error: safeMessage(e) };
        }
      }),
    );

    const failed = collected.filter((c) => c.error);
    if (failed.length === collected.length) return await finish('failed', failed[0].error);
    for (const f of failed) {
      const msg = f.error!.startsWith(SOURCE_LABEL[f.source] + ': ') ? f.error!.slice(SOURCE_LABEL[f.source].length + 2) : 'внутренняя ошибка';
      notes.push(`${SOURCE_DOWN[f.source]}: ${msg}`);
    }

    // 2. Слияние по всем источникам (кэшированные организации — тоже места) и запись в справочник.
    const cachedRows = await db.loadBusinesses([...new Set(collected.flatMap((c) => c.cachedIds))]);
    const all: Place[] = [];
    const ranges: { c: Collected; from: number; to: number }[] = [];
    for (const c of collected) {
      if (!c.fresh) continue;
      ranges.push({ c, from: all.length, to: all.length + c.fresh.length });
      all.push(...c.fresh);
    }
    all.push(...cachedRows.map(db.rowToPlace));
    const { places: merged, groupOf } = mergePlacesIndexed(all);
    const tUpsert = Date.now();
    const mergedIds = await db.upsertBusinesses(merged);
    console.log(`[search ${searchId}] upsert: ${merged.length} организаций, ${Date.now() - tUpsert} мс`);

    // Кэш — только по полностью собранным непустым источникам.
    for (const { c, from, to } of ranges) {
      if (!c.complete || to === from) continue;
      const ids = [...new Set(groupOf.slice(from, to).map((g) => mergedIds[g]))];
      await db.putCache(country, cityNorm, nicheNorm, c.source, ids, limit);
    }

    const ids = [...new Set(mergedIds)];
    found = ids.length;
    await db.updateProgress(searchId, { found_count: found, added_count: added });
    if (!cancelled) cancelled = await db.isCancelRequested(searchId);

    // 3. Кандидаты: ещё не лиды этого клиента. Обогащаем и фильтруем пачками по 10, лиды — в пределах квоты.
    const already = await db.existingLeadBusinessIds(search.owner_id, ids);
    // Порядок: по очереди из источников, внутри источника мобильные первыми.
    const bySource: string[][] = [];
    const cachedIndex = new Map(cachedRows.map((r, k) => [r.id, k]));
    const cachedBase = all.length - cachedRows.length;
    for (const c of collected) {
      if (c.fresh) {
        const r = ranges.find((x) => x.c === c)!;
        bySource.push(groupOf.slice(r.from, r.to).map((g) => mergedIds[g]));
      } else {
        bySource.push(
          c.cachedIds
            .filter((id) => cachedIndex.has(id))
            .map((id) => mergedIds[groupOf[cachedBase + cachedIndex.get(id)!]]),
        );
      }
    }
    const fresh = await db.loadBusinesses(ids.filter((id) => !already.has(id)));
    const rowById = new Map(fresh.map((r) => [r.id, r]));
    const order = orderCandidates(
      bySource.map((l) => l.filter((id) => rowById.has(id))),
      (id) => !!rowById.get(id)?.phone_is_mobile,
    );
    const candidates = order.map((id) => rowById.get(id)!);
    const enricher = makeEnricher(search.sources.includes('instagram'), deps, now, notes);
    let passedTotal = 0;
    let enrichMs = 0;

    // После отмены новые лиды не добавляются (уже добавленные остаются).
    for (let i = 0; !cancelled && i < candidates.length && added < search.max_leads; i += CHUNK) {
      const quota = await db.quotaLeft(search.owner_id);
      if (quota <= 0) {
        notes.push(QUOTA_NOTE);
        break;
      }
      const room = Math.min(search.max_leads - added, quota);
      const tEnrich = Date.now();
      const rows = await enricher(candidates.slice(i, i + CHUNK));
      enrichMs += Date.now() - tEnrich;
      // Отмена проверяется прямо перед записью лидов пачки.
      cancelled = await db.isCancelRequested(searchId);
      if (cancelled) break;
      const passed = rows.filter((r) => applyFilters(db.rowToPlace(r), filters));
      passedTotal += passed.length;
      const pass = passed.slice(0, room);
      added += await db.insertLeads(search.owner_id, searchId, pass.map((r) => r.id));
      await db.updateProgress(searchId, { found_count: found, added_count: added });
      // Месячный лимит — только если квота действительно исчерпана.
      if (pass.length === room && added < search.max_leads && (await db.quotaLeft(search.owner_id)) <= 0) {
        notes.push(QUOTA_NOTE);
        break;
      }
    }
    console.log(`[search ${searchId}] enrichment+filters: ${Math.round(enrichMs / 1000)} с, добавлено ${added}`);
    if (cancelled) notes.push(CANCEL_NOTE);
    else if (added < search.max_leads && !notes.includes(QUOTA_NOTE)) {
      notes.push(`Нашлось ${found} мест, новых для вас ${candidates.length}, по фильтрам подошло ${passedTotal}`);
    }

    return await finish(cancelled ? 'cancelled' : 'done', null);
  } catch (e) {
    return await finish('failed', safeMessage(e));
  }
}

/**
 * Обогащение. Свежесть раздельная: enriched_at — сайт, instagram_enriched_at — Instagram (оба 30 дней).
 * instagram_enriched_at ставится только после реальной попытки (есть сессия, клиент не заблокирован).
 */
function makeEnricher(useInstagram: boolean, deps: RunDeps, now: () => Date, notes: string[]) {
  const website = deps.enrichWebsite ?? enrichFromWebsite;
  let ig: InstagramClient | null = null;
  let igBlockedNoted = false;
  let igOffNoted = false;

  return async (rows: db.BusinessRow[]): Promise<db.BusinessRow[]> => {
    const stale = (at: string | null) => !at || now().getTime() - new Date(at).getTime() >= FRESH_MS;
    const out = rows.map((r) => ({ ...r }));
    const touched = new Set<db.BusinessRow>();
    const stamp = now().toISOString();

    // Сайты — параллельно в пределах пачки.
    await Promise.all(
      out
        .filter((r) => stale(r.enriched_at))
        .map(async (r) => {
          touched.add(r);
          r.enriched_at = stamp;
          if (!r.website || r.email) return;
          const w = await website(r.website).catch(() => ({ email: null, instagram: null }));
          if (w.email) {
            r.email = w.email;
            r.sources = [...new Set([...r.sources, 'website'])];
          }
          if (w.instagram && !r.instagram) r.instagram = w.instagram;
        }),
    );

    // Instagram — по одному (у клиента свои паузы); без сессии или при блокировке не ходим и не помечаем.
    if (useInstagram) {
      ig ??= (deps.instagramClient ?? (() => createInstagramClient()))();
      if (!ig.isEnabled() && !igOffNoted) {
        igOffNoted = true;
        notes.push('Instagram пока не подключён');
      }
      for (const r of out) {
        if (!r.instagram || !stale(r.instagram_enriched_at) || !ig.isEnabled() || ig.isBlocked()) continue;
        const p = await ig.enrich(r.instagram).catch(() => null);
        if (p === 'blocked') continue;
        touched.add(r);
        r.instagram_enriched_at = stamp;
        if (!p) continue;
        r.instagram_followers = p.followers ?? r.instagram_followers;
        if (!r.email && p.email) r.email = p.email;
        if (!r.phone && p.phone) {
          const n = normalizePhone(p.phone, r.country);
          if (n) {
            r.phone = n.e164;
            r.phone_is_mobile = n.isMobile;
          }
        }
        r.sources = [...new Set([...r.sources, 'instagram'])];
      }
      if (ig.isBlocked() && !igBlockedNoted) {
        igBlockedNoted = true;
        notes.push('Instagram временно недоступен — часть данных из него не добавлена');
      }
    }

    for (const r of touched) {
      await db.updateBusiness(r.id, {
        email: r.email,
        instagram: r.instagram,
        instagram_followers: r.instagram_followers,
        phone: r.phone,
        phone_is_mobile: r.phone_is_mobile,
        sources: r.sources,
        enriched_at: r.enriched_at,
        instagram_enriched_at: r.instagram_enriched_at,
      });
    }
    return out;
  };
}
