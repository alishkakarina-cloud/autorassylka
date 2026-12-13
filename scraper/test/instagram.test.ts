import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseInstagramProfile, createInstagramClient } from '../src/enrich/instagram';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/ig-profile.json', import.meta.url), 'utf8'));

describe('parseInstagramProfile', () => {
  it('описание, категория, посты и подписи', () => {
    const rich = JSON.parse(readFileSync(new URL('./fixtures/ig-profile-rich.json', import.meta.url), 'utf8'));
    expect(parseInstagramProfile(rich)).toMatchObject({
      followers: 5400,
      bio: 'Строим ЖК в Бишкеке с 2005 года\nГенподряд',
      category: 'Construction Company',
      postsCount: 312,
      lastPostAt: new Date(1765000000 * 1000).toISOString(),
      captions: ['ЖК «Ала-Тоо»: залили 9 этаж', 'Сдали вторую очередь'],
    });
  });
  it('parses fixture', () => {
    expect(parseInstagramProfile(fixture)).toEqual({
      followers: 1234,
      email: 'hello@coffee.kg',
      phone: '+996555123456',
      externalUrl: 'https://coffee.kg',
      bio: null,
      category: null,
      postsCount: null,
      lastPostAt: null,
      captions: [],
    });
  });
  it('null without data.user', () => {
    expect(parseInstagramProfile({})).toBeNull();
    expect(parseInstagramProfile({ data: { user: null } })).toBeNull();
    expect(parseInstagramProfile(null)).toBeNull();
  });
});

const resp = (status: number, body = '', headers: Record<string, string> = {}) => new Response(body, { status, headers });

describe('createInstagramClient', () => {
  it('no sessionid -> null, no request', async () => {
    const f = vi.fn();
    const c = createInstagramClient({ sessionId: '', fetchImpl: f as never });
    expect(await c.enrich('x')).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
  it('sends cookie + app id, parses, pauses 3-6s between calls only', async () => {
    const f = vi.fn(async () => resp(200, JSON.stringify(fixture)));
    const sleep = vi.fn(async () => {});
    const c = createInstagramClient({ sessionId: 'SID', fetchImpl: f as never, sleep, random: () => 0.5 });
    expect(await c.enrich('coffee')).toMatchObject({ followers: 1234 });
    expect(sleep).not.toHaveBeenCalled();
    await c.enrich('coffee2');
    expect(sleep).toHaveBeenCalledWith(4500);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('username=coffee');
    expect((init.headers as Record<string, string>).cookie).toBe('sessionid=SID');
    expect((init.headers as Record<string, string>)['x-ig-app-id']).toBe('936619743392459');
  });
  it.each([[401, ''], [403, ''], [302, ''], [200, '{"message":"checkpoint_required"}']])(
    'status %s -> blocked and no further requests',
    async (status, body) => {
      const f = vi.fn(async () =>
        resp(status, body, status === 302 ? { location: 'https://www.instagram.com/accounts/login/' } : {}),
      );
      const c = createInstagramClient({ sessionId: 'SID', fetchImpl: f as never, sleep: async () => {} });
      expect(await c.enrich('a')).toBe('blocked');
      expect(c.isBlocked()).toBe(true);
      expect(await c.enrich('b')).toBe('blocked');
      expect(f).toHaveBeenCalledTimes(1);
    },
  );
  it('404 -> null, not blocked', async () => {
    const c = createInstagramClient({ sessionId: 'SID', fetchImpl: (async () => resp(404)) as never });
    expect(await c.enrich('a')).toBeNull();
    expect(c.isBlocked()).toBe(false);
  });
});

import { instagramText } from '../src/enrich/instagram';
describe('instagramText', () => {
  it('собирает текст для ИИ', () => {
    const rich = JSON.parse(readFileSync(new URL('./fixtures/ig-profile-rich.json', import.meta.url), 'utf8'));
    const t = instagramText(parseInstagramProfile(rich)!);
    expect(t).toContain('5400');
    expect(t).toContain('Генподряд');
    expect(t).toContain('312');
    expect(t).toContain('2025-12-06');
    expect(t).toContain('залили 9 этаж');
  });
});
