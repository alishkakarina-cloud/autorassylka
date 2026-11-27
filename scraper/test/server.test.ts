import { describe, it, expect } from 'vitest';
import { buildServer } from '../src/server';
import { AUTH } from './worker-auth';

process.env.DEBUG_ROUTES = '1';
describe('POST /debug/dgis validation', () => {
  const app = buildServer();
  const post = (payload: object) => app.inject({ method: 'POST', url: '/debug/dgis', payload });

  it.each([{ limit: 'abc' }, { limit: 0 }, { limit: 201 }, { limit: 2.5 }, { limit: -3 }])(
    'rejects bad limit %o with 400',
    async (extra) => {
      const r = await post({ niche: 'кофейня', city: 'Бишкек', country: 'KG', ...extra });
      expect(r.statusCode).toBe(400);
    },
  );

  it('rejects missing niche and bad country with 400', async () => {
    expect((await post({ city: 'Бишкек', country: 'KG' })).statusCode).toBe(400);
    expect((await post({ niche: 'x', city: 'Бишкек', country: 'RU' })).statusCode).toBe(400);
  });

  it('unknown city → 422 without launching a browser', async () => {
    const r = await post({ niche: 'кофейня', city: 'Талас', country: 'KG', limit: 5 });
    expect(r.statusCode).toBe(422);
    expect(r.json().error).toBe('2ГИС: город не найден');
  });
});

describe('POST /debug/google validation', () => {
  const app = buildServer();
  const post = (payload: object) => app.inject({ method: 'POST', url: '/debug/google', payload });

  it.each([{ limit: 'abc' }, { limit: 0 }, { limit: 201 }, { limit: 2.5 }, { limit: -3 }])(
    'rejects bad limit %o with 400',
    async (extra) => {
      const r = await post({ niche: 'стоматология', city: 'Алматы', country: 'KZ', ...extra });
      expect(r.statusCode).toBe(400);
    },
  );

  it('rejects missing niche/city and non-ISO2 country with 400', async () => {
    expect((await post({ city: 'Алматы', country: 'KZ' })).statusCode).toBe(400);
    expect((await post({ niche: 'x', city: '  ', country: 'KZ' })).statusCode).toBe(400);
    expect((await post({ niche: 'x', city: 'Алматы', country: 'kz' })).statusCode).toBe(400);
    expect((await post({ niche: 'x', city: 'Алматы', country: 'KAZ' })).statusCode).toBe(400);
    expect((await post({ niche: 1, city: 'Алматы', country: 'KZ' })).statusCode).toBe(400);
  });
});

describe('POST /debug/enrich validation', () => {
  const app = buildServer();
  const post = (payload: object) => app.inject({ method: 'POST', url: '/debug/enrich', payload });
  it('400 on empty body, bad website, bad instagram', async () => {
    expect((await post({})).statusCode).toBe(400);
    expect((await post({ website: 123 })).statusCode).toBe(400);
    expect((await post({ instagram: 'a b/c' })).statusCode).toBe(400);
  });
  it('private website gives nulls, instagram without session gives null', async () => {
    const prev = process.env.IG_SESSIONID;
    process.env.IG_SESSIONID = '';
    const r = await post({ website: 'http://127.0.0.1/', instagram: 'coffee' });
    if (prev === undefined) delete process.env.IG_SESSIONID;
    else process.env.IG_SESSIONID = prev;
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ website: { email: null, instagram: null }, instagram: null });
  });
});

describe('debug routes switch', () => {
  it('without DEBUG_ROUTES=1 → 404', async () => {
    process.env.DEBUG_ROUTES = '0';
    const app = buildServer();
    const res = await app.inject({ method: 'POST', url: '/debug/dgis', payload: {} });
    process.env.DEBUG_ROUTES = '1';
    expect(res.statusCode).toBe(404);
  });
});

describe('POST /jobs/send-tick', () => {
  it('202, while a tick runs → 409, after it finishes → 202 again', async () => {
    let release!: () => void;
    let calls = 0;
    const app = buildServer({
      sendTick: () => {
        calls++;
        return new Promise((r) => (release = () => r({ sent: 0, failed: 0, skipped: 0, requeued: 0 })));
      },
    });
    const post = () => app.inject({ method: 'POST', url: '/jobs/send-tick', headers: AUTH });
    expect((await post()).statusCode).toBe(202);
    expect((await post()).statusCode).toBe(409);
    release();
    await new Promise((r) => setTimeout(r, 10));
    expect((await post()).statusCode).toBe(202);
    release();
    await new Promise((r) => setTimeout(r, 10));
    expect(calls).toBe(2);
  });
});

describe('секрет воркера', () => {
  const app = buildServer({ sendTick: async () => ({ sent: 0, failed: 0, skipped: 0, requeued: 0 }), imapTick: async () => ({ accounts: 0, fetched: 0, stored: 0 }) });
  const jobs = ['/jobs/search', '/jobs/verify-email', '/jobs/send-tick', '/jobs/imap-tick', '/jobs/inbound-wa'];
  it.each(jobs)('%s: без заголовка и с чужим секретом → 401', async (url) => {
    expect((await app.inject({ method: 'POST', url, payload: {} })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url, payload: {}, headers: { 'x-worker-secret': 'wrong' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url, payload: {}, headers: { 'x-worker-secret': 'test-worker-secret-' } })).statusCode).toBe(401);
  });
  it.each(['/%6Aobs/send-tick', '/%6aobs/imap-tick', '/jobs%2Fsend-tick', '//jobs/send-tick', '/JOBS/send-tick', '/%6Aobs/nope', '/jobs/%zz'])(
    'закодированный путь %s без секрета не доходит до обработчика',
    async (url) => {
      const r = await app.inject({ method: 'POST', url, payload: {} });
      expect([400, 401, 404]).toContain(r.statusCode);
      if (url === '/%6Aobs/send-tick' || url === '/%6aobs/imap-tick') expect(r.statusCode).toBe(401);
    },
  );
  it('верный секрет пропускает; /health открыт', async () => {
    expect((await app.inject({ method: 'POST', url: '/jobs/send-tick', headers: AUTH })).statusCode).toBe(202);
    expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
  });
  it('секрет не задан в окружении → 401 даже с заголовком', async () => {
    const prev = process.env.INBOUND_SECRET;
    delete process.env.INBOUND_SECRET;
    const r = await app.inject({ method: 'POST', url: '/jobs/send-tick', headers: { 'x-worker-secret': '' } });
    process.env.INBOUND_SECRET = prev;
    expect(r.statusCode).toBe(401);
  });
});
