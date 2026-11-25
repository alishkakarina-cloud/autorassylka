import Fastify from 'fastify';
import { searchDgis } from './sources/dgis';

interface DgisBody {
  niche?: string;
  city?: string;
  country?: 'KG' | 'KZ';
  limit?: unknown;
}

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
