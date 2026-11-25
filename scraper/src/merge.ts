import { normalizeName } from './normalize';
import type { Place } from './types';

function keys(p: Place): string[] {
  const k: string[] = [];
  if (p.phone) k.push('p:' + p.phone);
  if (p.websiteDomain) k.push('d:' + p.websiteDomain);
  const n = normalizeName(p.name);
  if (n && p.city) k.push('n:' + n + '|' + p.city.toLowerCase());
  return k;
}

const normAddr = (a: string) => a.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

function addressesCompatible(a: Place, b: Place): boolean {
  if (!a.address || !b.address) return true;
  const x = normAddr(a.address);
  const y = normAddr(b.address);
  return !x || !y || x === y;
}

function filled(p: Place): number {
  return Object.values(p).filter(
    (v) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0),
  ).length;
}

function mergeTwo(a: Place, b: Place): Place {
  const [main, other] = filled(b) > filled(a) ? [b, a] : [a, b];
  const out: Place = { ...main };
  const rec = out as unknown as Record<string, unknown>;
  for (const key of Object.keys(out) as (keyof Place)[]) {
    if (key === 'sources' || key === 'sourceUrls' || key === 'phoneIsMobile') continue;
    if (out[key] === null || out[key] === undefined || out[key] === '') rec[key] = other[key];
  }
  out.phoneIsMobile = out.phone ? (main.phone === out.phone ? main.phoneIsMobile : other.phoneIsMobile) : false;
  out.sources = [...new Set([...main.sources, ...other.sources])];
  out.sourceUrls = { ...other.sourceUrls, ...main.sourceUrls };
  return out;
}

export function mergePlaces(places: Place[]): Place[] {
  return mergePlacesIndexed(places).places;
}

/** То же, что mergePlaces, плюс groupOf[i] — индекс итогового места для входного places[i]. */
export function mergePlacesIndexed(places: Place[]): { places: Place[]; groupOf: number[] } {
  const parent = places.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const seen = new Map<string, number>();
  const byName = new Map<string, number[]>();
  places.forEach((p, i) => {
    for (const k of keys(p)) {
      if (k.startsWith('n:')) {
        // Ключ «название+город» сливает только записи без конфликта адресов (сети: «Бургер Кинг» на разных улицах).
        const bucket = byName.get(k) ?? [];
        for (const j of bucket) {
          if (addressesCompatible(p, places[j])) parent[find(i)] = find(j);
        }
        bucket.push(i);
        byName.set(k, bucket);
        continue;
      }
      const j = seen.get(k);
      if (j === undefined) seen.set(k, i);
      else parent[find(i)] = find(j);
    }
  });
  const groups = new Map<number, Place>();
  const order: number[] = [];
  places.forEach((p, i) => {
    const r = find(i);
    const cur = groups.get(r);
    if (!cur) {
      groups.set(r, p);
      order.push(r);
    } else groups.set(r, mergeTwo(cur, p));
  });
  const pos = new Map(order.map((r, k) => [r, k]));
  return { places: order.map((r) => groups.get(r)!), groupOf: places.map((_, i) => pos.get(find(i))!) };
}
