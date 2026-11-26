import { describe, it, expect } from 'vitest';
import { inSendWindow, timezoneFor, nextDelaySeconds } from '../src/send/schedule';

const kg = { country: 'KG', days: [1, 2, 3, 4, 5], hour_from: 10, hour_to: 19 };
// Бишкек = UTC+6. 2026-11-23 — понедельник.
const at = (iso: string) => new Date(iso);

describe('timezoneFor', () => {
  it('known + fallback', () => {
    expect(timezoneFor('KG')).toBe('Asia/Bishkek');
    expect(timezoneFor('kz')).toBe('Asia/Almaty');
    expect(timezoneFor('XX')).toBe('UTC');
  });
});

describe('inSendWindow', () => {
  it('Bishkek Monday boundaries', () => {
    expect(inSendWindow(at('2026-11-23T03:59:00Z'), kg)).toBe(false); // 09:59
    expect(inSendWindow(at('2026-11-23T04:00:00Z'), kg)).toBe(true); // 10:00
    expect(inSendWindow(at('2026-11-23T12:59:00Z'), kg)).toBe(true); // 18:59
    expect(inSendWindow(at('2026-11-23T13:00:00Z'), kg)).toBe(false); // 19:00
  });
  it('Saturday noon is closed', () => {
    expect(inSendWindow(at('2026-11-28T06:00:00Z'), kg)).toBe(false);
  });
  it('Almaty (UTC+5) differs from Bishkek (UTC+6)', () => {
    const t = at('2026-11-23T04:30:00Z'); // Бишкек 10:30, Алматы 09:30
    expect(inSendWindow(t, kg)).toBe(true);
    expect(inSendWindow(t, { ...kg, country: 'KZ' })).toBe(false);
  });
  it('weekday uses local date (Sun 23:00 UTC = Mon 05:00 Bishkek)', () => {
    expect(inSendWindow(at('2026-11-22T23:00:00Z'), { ...kg, hour_from: 0 })).toBe(true);
  });
  it('hour_to 24 allows 23:xx', () => {
    expect(inSendWindow(at('2026-11-23T17:30:00Z'), { ...kg, hour_to: 24 })).toBe(true);
  });
});

describe('nextDelaySeconds', () => {
  it('stays within [min,max]', () => {
    expect(nextDelaySeconds(60, 180, () => 0)).toBe(60);
    expect(nextDelaySeconds(60, 180, () => 0.999999)).toBe(180);
    expect(nextDelaySeconds(60, 60, () => 0.5)).toBe(60);
  });
});
