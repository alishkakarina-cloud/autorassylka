import { describe, it, expect } from 'vitest';
import { buildServer } from '../src/server';
import { AUTH } from './worker-auth';

describe('POST /jobs/imap-tick', () => {
  it('202, пока идёт чтение — 409, после — снова 202', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const app = buildServer({ imapTick: async () => (await gate, { accounts: 0, fetched: 0, stored: 0 }) });
    const post = () => app.inject({ method: 'POST', url: '/jobs/imap-tick', payload: {}, headers: AUTH });
    expect((await post()).statusCode).toBe(202);
    expect((await post()).statusCode).toBe(409);
    release();
    await new Promise((r) => setTimeout(r, 50));
    expect((await post()).statusCode).toBe(202);
  });
});
