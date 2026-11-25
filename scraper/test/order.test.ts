import { describe, it, expect } from 'vitest';
import { orderCandidates } from '../src/order';

describe('orderCandidates', () => {
  it('чередует источники, мобильные первыми внутри источника', () => {
    const mobile = new Set(['g3', 'd2']);
    const out = orderCandidates([['g1', 'g2', 'g3'], ['d1', 'd2', 'd3']], (id) => mobile.has(id));
    expect(out).toEqual(['g3', 'd2', 'g1', 'd1', 'g2', 'd3']);
  });
  it('общая организация один раз; хвост длинного источника в конце', () => {
    expect(orderCandidates([['a', 'b', 'c', 'd'], ['b', 'x']], () => false)).toEqual(['a', 'b', 'x', 'c', 'd']);
  });
  it('один источник и пустые списки', () => {
    expect(orderCandidates([['a', 'b']], () => false)).toEqual(['a', 'b']);
    expect(orderCandidates([[], []], () => false)).toEqual([]);
  });
});
