import { describe, it, expect } from 'vitest';
import { createLimiter } from '../src/limiter';

describe('createLimiter', () => {
  it('sync throw does not leak a slot', async () => {
    const lim = createLimiter(1);
    await expect(lim((() => { throw new Error('x'); }) as () => Promise<number>)).rejects.toThrow('x');
    await expect(lim(async () => 5)).resolves.toBe(5);
  });
  it('limits concurrency', async () => {
    const lim = createLimiter(2);
    let active = 0;
    let peak = 0;
    const job = async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 10));
      active--;
      return 1;
    };
    await Promise.all(Array.from({ length: 6 }, () => lim(job)));
    expect(peak).toBe(2);
  });
});

describe('browserLimiter', () => {
  it('three concurrent sessions never exceed 2 active', async () => {
    const { browserLimiter } = await import('../src/limiter');
    let active = 0;
    let peak = 0;
    const job = async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 15));
      active--;
    };
    await Promise.all([browserLimiter(job), browserLimiter(job), browserLimiter(job)]);
    expect(peak).toBe(2);
  });
});
