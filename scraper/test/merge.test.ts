import { describe, it, expect } from 'vitest';
import { mergePlaces } from '../src/merge';
import { toPlace } from '../src/normalize';
import { place } from './helpers';

describe('mergePlaces', () => {
  it('merges google+2gis by phone', () => {
    const g = toPlace({ source: 'google', sourceId: 'G1', url: 'g', name: 'Кофе Хаус', phones: ['0555 123 456'], rating: 4.5 }, 'KG');
    const d = toPlace({ source: '2gis', sourceId: 'D1', url: 'd', name: 'Coffee House', phones: ['+996555123456'], address: 'ул. Абая 1' }, 'KG');
    const r = mergePlaces([g, d]);
    expect(r).toHaveLength(1);
    expect([...r[0].sources].sort()).toEqual(['2gis', 'google']);
    expect(r[0].googlePlaceId).toBe('G1');
    expect(r[0].dgisId).toBe('D1');
    expect(r[0].address).toBe('ул. Абая 1');
    expect(r[0].rating).toBe(4.5);
    expect(Object.keys(r[0].sourceUrls).sort()).toEqual(['2gis', 'google']);
  });
  it('same name, different city -> not merged', () => {
    const r = mergePlaces([place({ name: 'Кофе', city: 'Бишкек' }), place({ name: 'Кофе', city: 'Ош' })]);
    expect(r).toHaveLength(2);
  });
  it('same name and city -> merged', () => {
    const r = mergePlaces([place({ name: 'ООО «Кофе»', city: 'Бишкек' }), place({ name: 'Кофе', city: 'Бишкек', sources: ['2gis'] })]);
    expect(r).toHaveLength(1);
  });
  it('same name+city but different addresses and phones -> not merged', () => {
    const r = mergePlaces([
      place({ name: 'Бургер Кинг', city: 'Бишкек', address: 'ул. Абая 1', phone: '+996555000001' }),
      place({ name: 'Бургер Кинг', city: 'Бишкек', address: 'пр. Чуй 50', phone: '+996555000002' }),
    ]);
    expect(r).toHaveLength(2);
  });
  it('same name+city, one address null -> merged', () => {
    const r = mergePlaces([
      place({ name: 'Бургер Кинг', city: 'Бишкек', address: 'ул. Абая 1' }),
      place({ name: 'Бургер Кинг', city: 'Бишкек', address: null }),
    ]);
    expect(r).toHaveLength(1);
  });
  it('same phone but different google place ids -> not merged; different dgis ids too', () => {
    expect(mergePlaces([
      place({ name: 'A', phone: '+996555000009', googlePlaceId: 'g1' }),
      place({ name: 'B', phone: '+996555000009', googlePlaceId: 'g2' }),
    ])).toHaveLength(2);
    expect(mergePlaces([
      place({ name: 'A', websiteDomain: 'a.kg', dgisId: 'd1' }),
      place({ name: 'B', websiteDomain: 'a.kg', dgisId: 'd2' }),
    ])).toHaveLength(2);
    expect(mergePlaces([
      place({ name: 'A', phone: '+996555000009', googlePlaceId: 'g1' }),
      place({ name: 'B', phone: '+996555000009', dgisId: 'd2' }),
    ])).toHaveLength(1);
  });
  it('same website domain -> merged', () => {
    expect(mergePlaces([place({ name: 'A', websiteDomain: 'a.kg' }), place({ name: 'B', websiteDomain: 'a.kg' })])).toHaveLength(1);
  });
  it('transitive merge', () => {
    const r = mergePlaces([
      place({ name: 'A', phone: '+996555000001' }),
      place({ name: 'B', phone: '+996555000001', websiteDomain: 'b.kg' }),
      place({ name: 'C', websiteDomain: 'b.kg' }),
    ]);
    expect(r).toHaveLength(1);
  });
});
