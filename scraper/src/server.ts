import Fastify from 'fastify';
import { searchDgis } from './sources/dgis';
import { searchGoogle } from './sources/google';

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
