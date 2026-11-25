import { describe, it, expect } from 'vitest';
import { normalizePhone, normalizeDomain, extractInstagram, normalizeName } from '../src/normalize';

describe('normalizePhone', () => {
  it('KG mobile local', () => expect(normalizePhone('0555 123 456', 'KG')).toEqual({ e164: '+996555123456', isMobile: true }));
  it('KG without plus', () => expect(normalizePhone('996 555 12-34-56', 'KG')?.e164).toBe('+996555123456'));
  it('KZ landline', () => expect(normalizePhone('+7 727 250 00 00', 'KZ')?.isMobile).toBe(false));
  it('KZ mobile', () => expect(normalizePhone('+7 701 123 45 67', 'KZ')?.isMobile).toBe(true));
  it('too short -> null', () => expect(normalizePhone('123456789', 'KG')).toBeNull());
  it('garbage', () => expect(normalizePhone('abc', 'KG')).toBeNull());
});
describe('normalizeDomain', () => {
  it('strips www and lowercases', () => expect(normalizeDomain('https://www.Coffee.kg/menu')).toBe('coffee.kg'));
  it('socials -> null', () => {
    expect(normalizeDomain('https://instagram.com/x')).toBeNull();
    expect(normalizeDomain('https://wa.me/996555')).toBeNull();
    expect(normalizeDomain('https://2gis.kg/bishkek')).toBeNull();
    expect(normalizeDomain('https://www.google.com/maps')).toBeNull();
  });
});
describe('extractInstagram', () => {
  it('user', () => expect(extractInstagram('https://www.instagram.com/coffee.kg/?hl=ru')).toBe('coffee.kg'));
  it('post -> null', () => expect(extractInstagram('https://instagram.com/p/abc')).toBeNull());
});
describe('normalizeName', () => {
  it('strips ОсОО/LLC/OOO', () => {
    expect(normalizeName('ОсОО Ромашка')).toBe('ромашка');
    expect(normalizeName('Ромашка LLC')).toBe('ромашка');
    expect(normalizeName('OOO Ромашка')).toBe('ромашка');
  });
  it('strips form and quotes', () => expect(normalizeName('ООО «Кофе Хаус»')).toBe('кофе хаус'));
});
