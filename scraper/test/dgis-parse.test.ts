import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseDgisItems } from '../src/sources/dgis-parse';
import { resolveDgisCity } from '../src/sources/dgis';

const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/dgis-coffee-bishkek.json', import.meta.url), 'utf8'),
);

describe('parseDgisItems', () => {
  const places = parseDgisItems(fixture);

  it('parses organisation cards', () => {
    expect(places.length).toBeGreaterThan(0);
    for (const p of places) {
      expect(p.source).toBe('2gis');
      expect(p.name).toBeTruthy();
      expect(p.sourceId).toMatch(/^\d+$/);
      expect(p.url).toBe(`https://2gis.kg/firm/${p.sourceId}`);
    }
  });

  it('extracts phones, instagram, website, point, city', () => {
    expect(places.some((p) => p.phones.length > 0)).toBe(true);
    expect(places.some((p) => p.instagram?.includes('instagram.com'))).toBe(true);
    const cooksoo = places.find((p) => p.name.startsWith('Cooksoo'))!;
    expect(cooksoo.website).toMatch(/^https?:\/\/cooksoo\.kamiqr\.com/);
    const aiza = places.find((p) => p.name.startsWith('Aiza'))!;
    expect(aiza.phones).toContain('+996225001619');
    expect(aiza.phones).toContain('+996700446644'); // номер из WhatsApp-ссылки
    expect(aiza.email).toBe('aizaterracebythebeach@gmail.com');
    expect(aiza.city).toBe('Бишкек');
    expect(aiza.category).toBe('Кофейни');
    expect(aiza.address).toBeTruthy();
    expect(aiza.lat).toBeCloseTo(42.82, 1);
    expect(aiza.lng).toBeCloseTo(74.6, 1);
  });

  it('rating is 1..5 or undefined, reviewsCount is a number', () => {
    for (const p of places) {
      if (p.rating !== undefined) {
        expect(p.rating).toBeGreaterThanOrEqual(1);
        expect(p.rating).toBeLessThanOrEqual(5);
      }
      if (p.reviewsCount !== undefined) expect(Number.isInteger(p.reviewsCount)).toBe(true);
    }
    expect(places.some((p) => p.rating !== undefined)).toBe(true);
  });

  it('uses domain override for url', () => {
    expect(parseDgisItems(fixture, '2gis.kz')[0].url).toMatch(/^https:\/\/2gis\.kz\/firm\/\d+$/);
  });

  it('returns [] for empty or foreign JSON', () => {
    expect(parseDgisItems(null)).toEqual([]);
    expect(parseDgisItems({})).toEqual([]);
    expect(parseDgisItems({ foo: 1 })).toEqual([]);
    expect(parseDgisItems({ result: { items: [] } })).toEqual([]);
    expect(parseDgisItems('oops')).toEqual([]);
  });

  it('skips non-organisation items (buildings, streets)', () => {
    expect(parseDgisItems({ result: { items: [{ id: '1', type: 'building', name: 'Дом' }] } })).toEqual([]);
  });

  it('throws when items lack expected fields', () => {
    expect(() => parseDgisItems({ result: { items: [{ foo: 1 }, { bar: 2 }] } })).toThrow(
      '2ГИС: не удалось разобрать выдачу',
    );
  });
});

describe('resolveDgisCity', () => {
  it('maps known cities (ru/en, any case)', () => {
    expect(resolveDgisCity('Бишкек')).toBe('bishkek');
    expect(resolveDgisCity('ош')).toBe('osh');
    expect(resolveDgisCity('ALMATY')).toBe('almaty');
    expect(resolveDgisCity(' Караганда ')).toBe('karaganda');
  });
  it('throws for unknown city', () => {
    expect(() => resolveDgisCity('Талас')).toThrow('2ГИС: город не найден');
  });
});
