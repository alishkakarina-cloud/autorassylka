import Fastify from 'fastify';
import { searchDgis } from './sources/dgis';
import { searchGoogle } from './sources/google';
import { enrichFromWebsite } from './enrich/website';
import { createInstagramClient } from './enrich/instagram';
import { runSearch } from './runner';
import { loadSearch } from './db';

interface DgisBody {
  niche?: string;
  city?: string;
  country?: 'KG' | 'KZ';
  limit?: unknown;
}

interface GoogleBody {
  niche?: unknown;
  city?: unknown;
  country?: unknown;
  limit?: unknown;
}

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const isLimit = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 200;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function buildServer() {
  const app = Fastify({ logger: true });
  app.get('/health', async () => ({ ok: true }));

  // Отладка и smoke: прямой сбор из 2ГИС.
  app.post<{ Body: DgisBody }>('/debug/dgis', async (req, reply) => {
    const { niche, city, country = 'KG', limit = 20 } = req.body ?? {};
    if (!niche || !city || (country !== 'KG' && country !== 'KZ')) {
      return reply.code(400).send({ error: 'niche, city, country (KG|KZ) обязательны' });
    }
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 200) {
      return reply.code(400).send({ error: 'limit — целое число от 1 до 200' });
    }
    try {
      return await searchDgis({
        niche,
        city,
        country,
        limit,
        shouldStop: async () => false,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return reply.code(msg.startsWith('2ГИС') ? 422 : 500).send({ error: msg });
    }
  });

  // Отладка и smoke: прямой сбор из Google Карт. country — любой ISO2.
  app.post<{ Body: GoogleBody }>('/debug/google', async (req, reply) => {
    const { niche, city, country = 'KG', limit = 20 } = req.body ?? {};
    if (!isText(niche) || !isText(city) || typeof country !== 'string' || !/^[A-Z]{2}$/.test(country)) {
      return reply.code(400).send({ error: 'niche, city, country (ISO2, например KZ) обязательны' });
    }
    if (!isLimit(limit)) return reply.code(400).send({ error: 'limit — целое число от 1 до 200' });
    try {
      return await searchGoogle({ niche, city, country, limit, shouldStop: async () => false });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return reply.code(msg.startsWith('Google Карты') ? 422 : 500).send({ error: msg });
    }
  });

  // Отладка и smoke: обогащение с сайта и из Instagram (без IG_SESSIONID Instagram не вызывается).
  app.post<{ Body: { website?: unknown; instagram?: unknown } }>('/debug/enrich', async (req, reply) => {
    const { website, instagram } = req.body ?? {};
    if (website === undefined && instagram === undefined) {
      return reply.code(400).send({ error: 'нужен website или instagram' });
    }
    if (website !== undefined && (!isText(website) || website.length > 2000)) {
      return reply.code(400).send({ error: 'website — непустая строка (URL)' });
    }
    if (instagram !== undefined && (!isText(instagram) || !/^[A-Za-z0-9._]{1,30}$/.test(instagram))) {
      return reply.code(400).send({ error: 'instagram — имя аккаунта (буквы, цифры, точка, подчёркивание)' });
    }
    return {
      website: website !== undefined ? await enrichFromWebsite(website as string) : null,
      instagram: instagram !== undefined ? await createInstagramClient().enrich(instagram as string) : null,
    };
  });

  // Задание от n8n: выполнить поиск, который n8n уже перевёл в running. Ответ — по окончании сбора.
  app.post<{ Body: { searchId?: unknown } }>('/jobs/search', async (req, reply) => {
    const searchId = req.body?.searchId;
    if (typeof searchId !== 'string' || !UUID.test(searchId)) {
      return reply.code(400).send({ error: 'searchId — uuid' });
    }
    const search = await loadSearch(searchId);
    if (!search) return reply.code(404).send({ error: 'поиск не найден' });
    if (search.status !== 'running') return reply.code(409).send({ error: `статус поиска: ${search.status}` });
    return runSearch(searchId);
  });
  return app;
}

const entry = process.argv[1]?.replace(/\\/g, '/').split('/').pop();
if (entry && import.meta.url.endsWith('/' + entry)) {
  buildServer()
    .listen({ port: 8090, host: '0.0.0.0' })
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
