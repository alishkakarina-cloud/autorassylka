import Fastify from 'fastify';
import { createHash, timingSafeEqual } from 'node:crypto';
import { searchDgis } from './sources/dgis';
import { searchGoogle } from './sources/google';
import { enrichFromWebsite } from './enrich/website';
import { createInstagramClient } from './enrich/instagram';
import { runSearch, type RunDeps } from './runner';
import { loadSearch, failRunningSearches, loadEmailAccount } from './db';
import { verifyEmailAccount } from './send/email';
import { handleInboundWa } from './inbox/inbound-wa';
import { runImapTick, type ImapTickStats } from './inbox/imap';
import { runSendTick, type SendDeps, type TickStats } from './send/sender';
import { startResearchLoop } from './enrich/research-loop';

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

/** Общий секрет n8n -> воркер (заголовок x-worker-secret). Нет секрета в окружении или заголовок не тот -> 401. */
export function workerAuthOk(header: unknown): boolean {
  const secret = process.env.INBOUND_SECRET;
  if (!secret || typeof header !== 'string') return false;
  const h = (v: string) => createHash('sha256').update(v).digest();
  return timingSafeEqual(h(header), h(secret));
}

/** Защищённый путь /jobs/*: проверяем и по найденному маршруту, и по декодированному пути (/%6Aobs/... Fastify декодирует сам). */
export function isJobsRequest(url: string, routeUrl?: string): boolean {
  if (routeUrl?.startsWith('/jobs/')) return true;
  let path = url.split('?')[0].split('#')[0];
  try {
    path = decodeURIComponent(path);
  } catch {
    return path.includes('%'); // битая кодировка: не пропускаем без секрета
  }
  return path.replace(/^\/+/, '/').toLowerCase().startsWith('/jobs');
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Поиски, которые сейчас выполняются в этом процессе: повторный запрос того же id → 409. */
const runningSearches = new Set<string>();
const verifyingEmails = new Set<string>();
/** Тик отправки идёт в этом процессе: повторный запрос → 409. */
let tickRunning = false;
/** Чтение входящих почты идёт в этом процессе: повторный запрос → 409. */
let imapRunning = false;

export function buildServer(opts: { runDeps?: RunDeps; sendDeps?: Partial<SendDeps>; sendTick?: () => Promise<TickStats>; imapTick?: () => Promise<ImapTickStats> } = {}) {
  const debugRoutes = process.env.DEBUG_ROUTES === '1';
  const app = Fastify({ logger: true });
  app.get('/health', async () => ({ ok: true }));
  // Все /jobs/* вызывает только n8n и только с общим секретом.
  app.addHook('onRequest', async (req, reply) => {
    if (isJobsRequest(req.url, req.routeOptions?.url) && !workerAuthOk(req.headers['x-worker-secret'])) {
      return reply.code(401).send({ error: 'unauthorized' });
    }
  });

  // Отладочные маршруты — только при DEBUG_ROUTES=1.
  if (debugRoutes) {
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
  }

  // Задание от n8n: запустить поиск, который n8n уже перевёл в running. Отвечаем сразу (202),
  // сбор идёт в фоне и сам пишет итог в searches (долгий запрос n8n не выдержал бы).
  app.post<{ Body: { searchId?: unknown } }>('/jobs/search', async (req, reply) => {
    const raw = req.body?.searchId;
    if (typeof raw !== 'string' || !UUID.test(raw)) {
      return reply.code(400).send({ error: 'searchId — uuid' });
    }
    const searchId = raw.toLowerCase();
    // Отметка ставится до первого await, чтобы два одновременных запроса не прошли оба.
    if (runningSearches.has(searchId)) return reply.code(409).send({ error: 'поиск уже выполняется' });
    runningSearches.add(searchId);
    let started = false;
    try {
      const search = await loadSearch(searchId);
      if (!search) return reply.code(404).send({ error: 'поиск не найден' });
      if (search.status !== 'running') return reply.code(409).send({ error: `статус поиска: ${search.status}` });
      started = true;
      runSearch(searchId, opts.runDeps)
        .catch((e) => console.error('runSearch failed', searchId, e))
        .finally(() => runningSearches.delete(searchId));
      return reply.code(202).send({ accepted: true });
    } finally {
      if (!started) runningSearches.delete(searchId);
    }
  });
  // Проверка почтового ящика клиента (SMTP verify + тестовое письмо). Отвечаем сразу (202).
  app.post<{ Body: { id?: unknown } }>('/jobs/verify-email', async (req, reply) => {
    const raw = req.body?.id;
    if (typeof raw !== 'string' || !UUID.test(raw)) return reply.code(400).send({ error: 'id — uuid' });
    const id = raw.toLowerCase();
    if (verifyingEmails.has(id)) return reply.code(409).send({ error: 'проверка уже идёт' });
    verifyingEmails.add(id);
    let started = false;
    try {
      const acc = await loadEmailAccount(id);
      if (!acc) return reply.code(404).send({ error: 'ящик не найден' });
      if (acc.status !== 'verifying') return reply.code(409).send({ error: `статус ящика: ${acc.status}` });
      started = true;
      verifyEmailAccount(id)
        .catch((e) => console.error('verifyEmailAccount failed', id, e))
        .finally(() => verifyingEmails.delete(id));
      return reply.code(202).send({ accepted: true });
    } finally {
      if (!started) verifyingEmails.delete(id);
    }
  });
  // Тик движка отправки (n8n раз в минуту). Отвечаем сразу (202), работа в фоне.
  app.post('/jobs/send-tick', async (_req, reply) => {
    if (tickRunning) return reply.code(409).send({ error: 'тик уже идёт' });
    tickRunning = true;
    (opts.sendTick ?? (() => runSendTick(opts.sendDeps)))()
      .then((s) => (s.sent || s.failed || s.skipped || s.requeued) && console.log('[send-tick]', JSON.stringify(s)))
      .catch((e) => console.error('runSendTick failed', e))
      .finally(() => (tickRunning = false));
    return reply.code(202).send({ accepted: true });
  });
  // Входящие WhatsApp и статусы доставки: n8n пересылает сюда messages.upsert / messages.update. Чужой формат → 202 и игнор.
  app.post('/jobs/inbound-wa', { bodyLimit: 256 * 1024 }, async (req, reply) => {
    try {
      await handleInboundWa(req.body);
    } catch (e) {
      console.error('handleInboundWa failed', e instanceof Error ? e.message : e);
      return reply.code(500).send({ error: 'ошибка обработки' });
    }
    return reply.code(202).send({ accepted: true });
  });
  // Чтение входящих по IMAP (n8n раз в 5 минут). Отвечаем сразу (202), работа в фоне.
  app.post('/jobs/imap-tick', async (_req, reply) => {
    if (imapRunning) return reply.code(409).send({ error: 'чтение входящих уже идёт' });
    imapRunning = true;
    (opts.imapTick ?? (() => runImapTick()))()
      .then((s) => (s.fetched || s.stored) && console.log('[imap-tick]', JSON.stringify(s)))
      .catch((e) => console.error('runImapTick failed', e))
      .finally(() => (imapRunning = false));
    return reply.code(202).send({ accepted: true });
  });
  return app;
}

const entry = process.argv[1]?.replace(/\\/g, '/').split('/').pop();
if (entry && import.meta.url.endsWith('/' + entry)) {
  // Процесс один: всё, что числилось running, прервано перезапуском.
  failRunningSearches('Сбор прерван: сборщик перезапускался')
    .then((n) => n && console.log(`[startup] помечено прерванными поисков: ${n}`))
    .catch((e) => console.error('[startup] failRunningSearches', e));
  startResearchLoop();
  buildServer()
    .listen({ port: 8090, host: '0.0.0.0' })
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
