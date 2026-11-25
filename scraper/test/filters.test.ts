import { describe, it, expect } from 'vitest';
import { applyFilters } from '../src/filters';
import { place } from './helpers';

describe('applyFilters', () => {
  it('ratingMin', () => {
    expect(applyFilters(place({ rating: 3.9 }), { ratingMin: 4 })).toBe(false);
    expect(applyFilters(place({ rating: null }), { ratingMin: 4 })).toBe(false);
    expect(applyFilters(place({ rating: 4.0 }), { ratingMin: 4 })).toBe(true);
  });
  it('hasWebsite false', () => {
    expect(applyFilters(place({ website: null }), { hasWebsite: false })).toBe(true);
    expect(applyFilters(place({ website: 'https://a.kg' }), { hasWebsite: false })).toBe(false);
  });
  it('hasWhatsapp', () => {
    expect(applyFilters(place({ phoneIsMobile: true }), { hasWhatsapp: true })).toBe(true);
    expect(applyFilters(place({ phoneIsMobile: false }), { hasWhatsapp: true })).toBe(false);
  });
  it('no filters passes', () => expect(applyFilters(place(), {})).toBe(true));
});
