// Живые тесты исполнителя поиска: настоящая БД, поддельные источники через deps.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { loadLiveEnv, adminClient } from './live-env';
import type { RawPlace } from '../src/types';
import type { DgisSearchOpts } from '../src/sources/dgis';

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });
const hasEnv = loadLiveEnv();
const { runSearch } = await import('../src/runner');
const { buildServer } = await import('../src/server');
const { normalizeName } = await import('../src/normalize');

const admin = hasEnv ? adminClient() : (null as never);
const RUN = Math.random().toString(36).slice(2, 8);
const userIds: string[] = [];
const niches: string[] = [];
const noWebsite = async () => ({ email: null, instagram: null });

type Fake = ((o: DgisSearchOpts) => Promise<RawPlace[]>) & { calls: number };
function fake(impl: (o: DgisSearchOpts) => Promise<RawPlace[]> | RawPlace[]): Fake {
  const f = (async (o: DgisSearchOpts) => {
    f.calls++;
    return impl(o);
  }) as Fake;
  f.calls = 0;
  return f;
}

const usedPhones = new Set<string>();
/** Уникальные мобильные номера KG, которых точно нет в справочнике (иначе тест тронул бы чужую организацию). */
async function freshPhones(n: number): Promise<string[]> {
  for (;;) {
    const list: string[] = [];
    while (list.length < n) {
      const p = '+996555' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0');
      if (!usedPhones.has(p) && !list.includes(p)) list.push(p);
    }
    const { data, error } = await admin.from('businesses').select('id').in('phone', list);
    if (error) throw error;
    if (!data.length) {
      list.forEach((p) => usedPhones.add(p));
      return list;
    }
  }
}

function raw(source: 'google' | '2gis', key: string, phone: string | null, extra: Partial<RawPlace> = {}): RawPlace {
  return {
    source,
    sourceId: `t${RUN}-${source}-${key}`,
    url: `https://example.test/${source}/${key}`,
    name: `Тест ${RUN} ${source} ${key}`,
    phones: phone ? [phone] : [],
    ...extra,
  };
}

async function client(maxLeadsMonth = 1000): Promise<string> {
  const { data, error } = await admin.auth.admin.createUser({
    email: `runner-${RUN}-${userIds.length}@example.com`,
    password: randomUUID(),
    email_confirm: true,
  });
  if (error) throw error;
  userIds.push(data.user.id);
  const { error: e2 } = await admin
    .from('profiles')
    .update({ is_blocked: false, max_leads_month: maxLeadsMonth })
    .eq('id', data.user.id);
  if (e2) throw e2;
  return data.user.id;
}

function niche(tag: string): string {
  const n = `тест ${RUN} ${tag}`;
  niches.push(normalizeName(n));
  return n;
}

async function search(
  owner: string,
  o: { niche: string; sources: string[]; maxLeads?: number; filters?: object; country?: string; status?: string },
): Promise<string> {
  const { data, error } = await admin
    .from('searches')
    .insert({
      owner_id: owner,
      niche: o.niche,
      country: o.country ?? 'KG',
      city: 'Бишкек',
      sources: o.sources,
      filters: o.filters ?? {},
      max_leads: o.maxLeads ?? 10,
      status: o.status ?? 'running',
      started_at: new Date().toISOString(),
    })
    .select('id')
    .single();
  if (error) throw error;
  return data.id;
}

async function leadsOf(owner: string) {
  const { data, error } = await admin.from('leads').select('business_id, search_id').eq('owner_id', owner);
  if (error) throw error;
  return data;
}

async function row(searchId: string) {
  const { data, error } = await admin.from('searches').select('*').eq('id', searchId).single();
  if (error) throw error;
  return data;
}

afterAll(async () => {
  if (!hasEnv) return;
  // Сначала собираем организации теста (по их id источников), потом удаляем пользователей (каскад лидов/поисков).
  const ids = new Set<string>();
  for (const col of ['google_place_id', 'dgis_id']) {
    const { data } = await admin.from('businesses').select('id').like(col, `t${RUN}-%`);
    for (const r of data ?? []) ids.add(r.id);
  }
  for (const id of userIds) await admin.auth.admin.deleteUser(id);
  if (ids.size) await admin.from('businesses').delete().in('id', [...ids]);
  if (niches.length) await admin.from('search_cache').delete().in('niche_norm', niches);
});

describe.skipIf(!hasEnv)('runSearch (live DB, fake sources)', () => {
  let shared: { niche: string; google: Fake; dgis: Fake; firstOwner: string };

  beforeAll(async () => {
    const ph = await freshPhones(8);
    // google: 5 мест, 2gis: 5 мест; 2 из 2gis совпадают с google по телефону → 8 уникальных.
    const google = fake(() => [0, 1, 2, 3, 4].map((i) => raw('google', `a${i}`, ph[i])));
    const dgis = fake(() => [
      raw('2gis', 'b0', ph[0]),
      raw('2gis', 'b1', ph[1]),
      raw('2gis', 'b2', ph[5]),
      raw('2gis', 'b3', ph[6]),
      raw('2gis', 'b4', ph[7]),
    ]);
    shared = { niche: niche('кофе'), google, dgis, firstOwner: '' };
  });

  it('two sources, 2 phone matches → found 8, added 8, 8 leads and 8 businesses', async () => {
    const owner = await client();
    shared.firstOwner = owner;
    const id = await search(owner, { niche: shared.niche, sources: ['google', '2gis'] });
    const res = await runSearch(id, {
      sources: { google: shared.google, '2gis': shared.dgis },
      enrichWebsite: noWebsite,
    });
    expect(res).toMatchObject({ status: 'done', found: 8, added: 8, error: null });
    const leads = await leadsOf(owner);
    expect(leads).toHaveLength(8);
    expect(leads.every((l) => l.search_id === id)).toBe(true);
    const ids = [...new Set(leads.map((l) => l.business_id))];
    const { data: biz } = await admin.from('businesses').select('id, sources, phone').in('id', ids);
    expect(biz).toHaveLength(8);
    expect(biz!.filter((b) => b.sources.includes('google') && b.sources.includes('2gis'))).toHaveLength(2);
    const r = await row(id);
    expect(r).toMatchObject({ status: 'done', found_count: 8, added_count: 8, error: null });
    expect(r.finished_at).not.toBeNull();
    // кэш записан по каждому источнику
    const { data: cache } = await admin
      .from('search_cache')
      .select('source, business_ids, collect_limit')
      .eq('niche_norm', normalizeName(shared.niche));
    expect(cache).toHaveLength(2);
    for (const c of cache!) expect(c.business_ids).toHaveLength(5);
  });

  it('same niche+city by another client → sources not called, leads from cache', async () => {
    const owner = await client();
    const before = shared.google.calls + shared.dgis.calls;
    const id = await search(owner, { niche: shared.niche, sources: ['google', '2gis'] });
    const res = await runSearch(id, {
      sources: { google: shared.google, '2gis': shared.dgis },
      enrichWebsite: noWebsite,
    });
    expect(shared.google.calls + shared.dgis.calls - before).toBe(0);
    expect(res).toMatchObject({ status: 'done', found: 8, added: 8 });
    expect(await leadsOf(owner)).toHaveLength(8);
    // организации не задвоились
    const { data: first } = await admin.from('leads').select('business_id').eq('owner_id', shared.firstOwner);
    const a = new Set(first!.map((l) => l.business_id));
    expect((await leadsOf(owner)).every((l) => a.has(l.business_id))).toBe(true);
  });

  it('bigger search than cached collect_limit → cache ignored, source called again', async () => {
    const owner = await client();
    const before = shared.google.calls;
    const id = await search(owner, { niche: shared.niche, sources: ['google'], maxLeads: 50 });
    const res = await runSearch(id, { sources: { google: shared.google }, enrichWebsite: noWebsite });
    expect(shared.google.calls - before).toBe(1);
    expect(res.status).toBe('done');
  });

  it('max_leads_month = 3 → added 3 and quota note (Review Focus 3)', async () => {
    const owner = await client(3);
    const ph = await freshPhones(8);
    const g = fake(() => ph.map((p, i) => raw('google', `q${i}`, p)));
    const id = await search(owner, { niche: niche('квота'), sources: ['google'] });
    const res = await runSearch(id, { sources: { google: g }, enrichWebsite: noWebsite });
    expect(res.status).toBe('done');
    expect(res.found).toBe(8);
    expect(res.added).toBe(3);
    expect(res.note).toContain('Достигнут месячный лимит лидов');
    expect(await leadsOf(owner)).toHaveLength(3);
    expect((await row(id)).note).toContain('Достигнут месячный лимит лидов');
  });

  it('cancel_requested after first 10 places → cancelled, 1 ≤ added < 30 (Review Focus 4)', async () => {
    const owner = await client();
    const ph = await freshPhones(30);
    const n = niche('отмена');
    let id = '';
    const g = fake(async (o) => {
      const out: RawPlace[] = [];
      for (let i = 0; i < 30; i++) {
        if (i === 10) await admin.from('searches').update({ cancel_requested: true }).eq('id', id);
        if (await o.shouldStop()) break;
        out.push(raw('google', `c${i}`, ph[i]));
      }
      return out;
    });
    id = await search(owner, { niche: n, sources: ['google'], maxLeads: 100 });
    const res = await runSearch(id, { sources: { google: g }, enrichWebsite: noWebsite });
    expect(res.status).toBe('cancelled');
    expect(res.added).toBeGreaterThanOrEqual(1);
    expect(res.added).toBeLessThan(30);
    expect(await leadsOf(owner)).toHaveLength(res.added);
    const r = await row(id);
    expect(r.status).toBe('cancelled');
    expect(r.finished_at).not.toBeNull();
    // неполный сбор не кэшируется
    const { data: cache } = await admin.from('search_cache').select('id').eq('niche_norm', normalizeName(n));
    expect(cache).toHaveLength(0);
  });

  it('single source throws 2GIS parse error → failed with that text (Review Focus 1)', async () => {
    const owner = await client();
    const d = fake(async () => {
      throw new Error('2ГИС: не удалось разобрать выдачу');
    });
    const id = await search(owner, { niche: niche('ошибка'), sources: ['2gis'] });
    const res = await runSearch(id, { sources: { '2gis': d }, enrichWebsite: noWebsite });
    expect(res.status).toBe('failed');
    expect(res.error).toContain('2ГИС: не удалось разобрать выдачу');
    expect(res.added).toBe(0);
    const r = await row(id);
    expect(r).toMatchObject({ status: 'failed', added_count: 0 });
    expect(r.error).toContain('2ГИС: не удалось разобрать выдачу');
  });

  it('one source fails, other works → done with note; unknown errors are not leaked', async () => {
    const owner = await client();
    const ph = await freshPhones(2);
    const g = fake(() => ph.map((p, i) => raw('google', `h${i}`, p)));
    const d = fake(async () => {
      throw new Error('2ГИС: доступ временно ограничен');
    });
    const id = await search(owner, { niche: niche('частично'), sources: ['google', '2gis'] });
    const res = await runSearch(id, { sources: { google: g, '2gis': d }, enrichWebsite: noWebsite });
    expect(res).toMatchObject({ status: 'done', added: 2, error: null });
    expect(res.note).toContain('2ГИС недоступен');

    const owner2 = await client();
    const boom = fake(async () => {
      throw new Error('ECONNRESET secret internals');
    });
    const id2 = await search(owner2, { niche: niche('внутр'), sources: ['google'] });
    const res2 = await runSearch(id2, { sources: { google: boom }, enrichWebsite: noWebsite });
    expect(res2.status).toBe('failed');
    expect(res2.error).toBe('Сбор прерван: внутренняя ошибка сборщика');
  });

  it('2gis outside KG/KZ is skipped with note', async () => {
    const owner = await client();
    const ph = await freshPhones(1);
    const g = fake(() => [raw('google', 'ru0', ph[0])]);
    const d = fake(() => []);
    const id = await search(owner, { niche: niche('рф'), sources: ['google', '2gis'], country: 'RU' });
    const res = await runSearch(id, { sources: { google: g, '2gis': d }, enrichWebsite: noWebsite });
    expect(d.calls).toBe(0);
    expect(res).toMatchObject({ status: 'done', added: 1 });
    expect(res.note).toContain('2ГИС');
  });

  it('filter hasWebsite:false → only places without website added', async () => {
    const owner = await client();
    const ph = await freshPhones(5);
    const g = fake(() =>
      ph.map((p, i) => raw('google', `w${i}`, p, i < 2 ? { website: `https://t${RUN}-site${i}.kg/` } : {})),
    );
    let enrichCalls = 0;
    const id = await search(owner, { niche: niche('сайт'), sources: ['google'], filters: { hasWebsite: false } });
    const res = await runSearch(id, {
      sources: { google: g },
      enrichWebsite: async () => {
        enrichCalls++;
        return { email: `info@t${RUN}.kg`, instagram: null };
      },
    });
    expect(res).toMatchObject({ status: 'done', found: 5, added: 3 });
    const leads = await leadsOf(owner);
    const { data: biz } = await admin.from('businesses').select('website').in('id', leads.map((l) => l.business_id));
    expect(biz!.every((b) => b.website === null)).toBe(true);
    expect(enrichCalls).toBe(2);
    // обогащение записано в справочник
    const { data: withSite } = await admin
      .from('businesses')
      .select('email, enriched_at')
      .like('google_place_id', `t${RUN}-google-w%`)
      .not('website', 'is', null);
    expect(withSite!.every((b) => b.email === `info@t${RUN}.kg` && b.enriched_at)).toBe(true);
  });
});

describe.skipIf(!hasEnv)('POST /jobs/search', () => {
  const app = buildServer();
  const post = (payload: object) => app.inject({ method: 'POST', url: '/jobs/search', payload });

  it('400 on bad uuid, 404 on unknown, 409 when not running', async () => {
    expect((await post({})).statusCode).toBe(400);
    expect((await post({ searchId: 'abc' })).statusCode).toBe(400);
    expect((await post({ searchId: randomUUID() })).statusCode).toBe(404);
    const owner = await client();
    const id = await search(owner, { niche: niche('очередь'), sources: ['google'], status: 'queued' });
    expect((await post({ searchId: id })).statusCode).toBe(409);
  });
});
