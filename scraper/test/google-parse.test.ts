import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  parseGoogleList,
  parseGooglePlace,
  parseRatingLabel,
  coordsFromUrl,
  placeIdFromUrl,
  isGoogleBlocked,
  isGoogleNoResults,
  sameContacts,
  createEmptyPlaceTracker,
} from '../src/sources/google-parse';
import { googleSearchUrl } from '../src/sources/google';
import { normalizePhone, toPlace } from '../src/normalize';

const fx = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const list = fx('google-list.html');
const place1 = fx('google-place-1.html');
const place2 = fx('google-place-2.html');
const urlOf = (html: string) => html.match(/^<!-- url: (\S+) -->/)![1];

describe('parseGoogleList', () => {
  const items = parseGoogleList(list);

  it('returns ≥ 5 cards with name, url, placeId', () => {
    expect(items.length).toBeGreaterThanOrEqual(5);
    for (const it of items) {
      expect(it.name).toBeTruthy();
      expect(it.url).toMatch(/^https:\/\/www\.google\.com\/maps\/place\//);
      expect(it.url).not.toContain('?');
      expect(it.placeId).toMatch(/^0x[0-9a-f]+:0x[0-9a-f]+$/);
    }
    expect(new Set(items.map((i) => i.placeId)).size).toBe(items.length);
  });

  it('reads rating, reviews count and category of a card', () => {
    const a = items.find((i) => i.name === 'Adriano Coffee')!;
    expect(a).toMatchObject({ rating: 4.5, reviewsCount: 1365, category: 'Кофейня' });
    expect(a.placeId).toBe('0x389eb673c2da4693:0xf6cb4611c4db3116');
  });

  it('HTML without a feed (consent page, place page) → []', () => {
    const consent =
      '<html><body><form action="https://consent.google.com/save"><button>Отклонить все</button><button>Принять все</button></form></body></html>';
    expect(parseGoogleList(consent)).toEqual([]);
    expect(parseGoogleList(place1)).toEqual([]);
    expect(parseGoogleList('')).toEqual([]);
  });

  it('feed with changed markup (place links without href) → throws', () => {
    expect(() => parseGoogleList(fx('google-list-broken.html'))).toThrow(
      new Error('Google Карты: не удалось разобрать выдачу'),
    );
  });
});

describe('parseGooglePlace', () => {
  it('reads phone accepted by normalizePhone(KG), website, address, category, coords', () => {
    const p = parseGooglePlace(place1, urlOf(place1));
    expect(p.name).toBe('Adriano Coffee');
    expect(p.phones).toEqual(['0555 222 573']);
    expect(normalizePhone(p.phones![0], 'KG')).toMatchObject({ e164: '+996555222573', isMobile: true });
    expect(p.website).toBe('https://www.instagram.com/adriano_coffee/');
    expect(p.address).toBe('171/1 просп. Юнусалиева, Бишкек');
    expect(p.category).toBe('Кофейня');
    expect(p.rating).toBe(4.5);
    expect(p.sourceId).toBe('0x389eb673c2da4693:0xf6cb4611c4db3116');
    // Точка места (!3d!4d), а не центр карты (@…).
    expect(p.lat).toBeCloseTo(42.830546, 5);
    expect(p.lng).toBeCloseTo(74.6218758, 5);
  });

  it('second place: landline phone is normalized too', () => {
    const p = parseGooglePlace(place2, urlOf(place2));
    expect(p.name).toBe('Кофейня 135');
    expect(p.phones!.length).toBe(1);
    expect(normalizePhone(p.phones![0], 'KG')?.e164).toBe('+996312622828');
    expect(p.category).toBe('Кафе');
    expect(p.address).toContain('Московская');
  });

  it('without url: no coords and no sourceId, other fields still parsed', () => {
    const p = parseGooglePlace(place1);
    expect(p.lat).toBeUndefined();
    expect(p.sourceId).toBeUndefined();
    expect(p.phones!.length).toBe(1);
  });

  it('HTML without a place panel → empty phones, no name', () => {
    const p = parseGooglePlace('<html><body><h1>Результаты</h1></body></html>');
    expect(p.phones).toEqual([]);
    expect(p.name).toBeUndefined();
  });
});

describe('google helpers', () => {
  it('placeIdFromUrl / coordsFromUrl', () => {
    const u =
      'https://www.google.com/maps/place/X/@42.83,74.54,13z/data=!4m11!3m6!1s0x389eb673c2da4693:0xF6CB4611C4DB3116!8m2!3d42.8!4d74.6!16s';
    expect(placeIdFromUrl(u)).toBe('0x389eb673c2da4693:0xf6cb4611c4db3116');
    expect(coordsFromUrl(u)).toEqual({ lat: 42.8, lng: 74.6 });
    expect(coordsFromUrl('https://www.google.com/maps/@43.2,76.9,12z')).toEqual({ lat: 43.2, lng: 76.9 });
    expect(coordsFromUrl('https://www.google.com/maps/search/x')).toBeUndefined();
  });

  it('parseRatingLabel (ru/en)', () => {
    expect(parseRatingLabel('4,5-звездочные Отзывов: 1 365')).toEqual({ rating: 4.5, reviewsCount: 1365 });
    expect(parseRatingLabel('4.2 stars 1,024 Reviews')).toEqual({ rating: 4.2, reviewsCount: 1024 });
    expect(parseRatingLabel('5-звездочные ')).toEqual({ rating: 5 });
  });

  it('isGoogleBlocked: sorry page yes, normal pages no', () => {
    expect(isGoogleBlocked('https://www.google.com/sorry/index?continue=x', '')).toBe(true);
    expect(
      isGoogleBlocked('https://www.google.com/maps', '<div class="g-recaptcha"></div>Our systems have detected unusual traffic'),
    ).toBe(true);
    expect(isGoogleBlocked('https://www.google.com/maps/search/x', list)).toBe(false);
    expect(isGoogleBlocked('https://www.google.com/maps/place/x', place1)).toBe(false);
  });

  it('googleSearchUrl: niche + city in query, hl=ru, gl=country', () => {
    expect(googleSearchUrl('стоматология', 'Алматы', 'KZ')).toBe(
      `https://www.google.com/maps/search/${encodeURIComponent('стоматология Алматы')}?hl=ru&gl=kz`,
    );
  });
});

describe('google review guards', () => {
  it('place-1 through toPlace: instagram site → website null, instagram handle', () => {
    const p = parseGooglePlace(place1, urlOf(place1));
    const pl = toPlace({ source: 'google', sourceId: p.sourceId!, url: urlOf(place1), name: p.name!, ...p, phones: p.phones! }, 'KG');
    expect(pl.website).toBeNull();
    expect(pl.websiteDomain).toBeNull();
    expect(pl.instagram).toBe('adriano_coffee');
    expect(pl.phone).toBe('+996555222573');
    expect(pl.googlePlaceId).toBe('0x389eb673c2da4693:0xf6cb4611c4db3116');
  });

  it('isGoogleNoResults', () => {
    expect(isGoogleNoResults('По запросу «xyz» ничего не найдено. Ничего не найдено')).toBe(true);
    expect(isGoogleNoResults("Google Maps can't find xyz")).toBe(true);
    expect(isGoogleNoResults('Результаты Adriano Coffee 4,5')).toBe(false);
  });

  it('sameContacts: stale panel detection', () => {
    const a = parseGooglePlace(place1);
    const b = parseGooglePlace(place2);
    expect(sameContacts(undefined, a)).toBe(false);
    expect(sameContacts(a, a)).toBe(true);
    expect(sameContacts(a, b)).toBe(false);
    expect(sameContacts({ phones: [] }, { phones: [] })).toBe(false); // пустые не сравниваем
  });

  it('createEmptyPlaceTracker: 5 empty places in a row → parse error, a filled one resets', () => {
    const t = createEmptyPlaceTracker(5);
    for (let i = 0; i < 4; i++) t.check({ phones: [] });
    t.check({ phones: [], address: 'x' });
    for (let i = 0; i < 4; i++) t.check({ phones: [] });
    expect(() => t.check({ phones: [] })).toThrow(new Error('Google Карты: не удалось разобрать выдачу'));
  });
});
