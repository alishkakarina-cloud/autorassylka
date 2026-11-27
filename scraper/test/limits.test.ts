import { describe, it, expect } from 'vitest';
import { warmupLimit } from '../src/send/limits';

// Подключён 2026-11-20 14:00 по Бишкеку (08:00Z) — день 1 = 20 ноября.
const connected = new Date('2026-11-20T08:00:00Z');
const day = (n: number) => new Date(Date.UTC(2026, 10, 20 + n - 1, 8, 0, 0));

describe('warmupLimit', () => {
  it('stages 10/20/35/daily', () => {
    expect(warmupLimit(connected, 50, day(1))).toBe(10);
    expect(warmupLimit(connected, 50, day(2))).toBe(10);
    expect(warmupLimit(connected, 50, day(3))).toBe(20);
    expect(warmupLimit(connected, 50, day(5))).toBe(35);
    expect(warmupLimit(connected, 50, day(7))).toBe(50);
    expect(warmupLimit(connected, 50, day(8))).toBe(50);
  });
  it('admin daily limit caps every stage', () => {
    expect(warmupLimit(connected, 30, day(8))).toBe(30);
    expect(warmupLimit(connected, 30, day(1))).toBe(10);
    expect(warmupLimit(connected, 5, day(5))).toBe(5);
  });
  it('day boundary is Bishkek midnight, not UTC', () => {
    // 21 ноября 00:30 Бишкек = 20 ноября 18:30Z → день 2, лимит ещё 10
    expect(warmupLimit(connected, 50, new Date('2026-11-20T18:30:00Z'))).toBe(10);
    // 22 ноября 00:30 Бишкек = 21 ноября 18:30Z → день 3
    expect(warmupLimit(connected, 50, new Date('2026-11-21T18:30:00Z'))).toBe(20);
  });
  it('connected late evening UTC counts as Bishkek next day', () => {
    // 20:00Z 20 ноября = 02:00 21 ноября Бишкек → день 1 = 21 ноября; 23 ноября — день 3
    expect(warmupLimit(new Date('2026-11-20T20:00:00Z'), 50, new Date('2026-11-23T04:00:00Z'))).toBe(20);
  });
  it('clock before connection → day 1', () => {
    expect(warmupLimit(connected, 50, new Date('2026-11-19T00:00:00Z'))).toBe(10);
  });
});

describe('warmup не сбрасывается при переподключении', () => {
  it('считается от warmup_started_at, а не от последнего подключения', () => {
    const started = new Date('2026-11-10T08:00:00Z');
    // переподключились 19 ноября, но прогрев начат 10-го → день 10 → полный лимит
    expect(warmupLimit(started, 50, new Date('2026-11-19T09:00:00Z'))).toBe(50);
    // если бы считали от переподключения (19-го), лимит был бы 10
    expect(warmupLimit(new Date('2026-11-19T08:00:00Z'), 50, new Date('2026-11-19T09:00:00Z'))).toBe(10);
  });
});
