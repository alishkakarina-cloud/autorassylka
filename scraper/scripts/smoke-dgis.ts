// Ручная проверка источника 2ГИС.
// npx tsx scripts/smoke-dgis.ts [ниша] [город] [KG|KZ] [limit] [--fixture путь.json]
import { writeFileSync } from 'node:fs';
import { searchDgis } from '../src/sources/dgis';

const args = process.argv.slice(2);
const fi = args.indexOf('--fixture');
const fixture = fi >= 0 ? args.splice(fi, 2)[1] : null;
const [niche = 'кофейня', city = 'Бишкек', country = 'KG', limitS = '10'] = args;
const limit = Number(limitS);

const raw: any[] = [];
const t0 = Date.now();
const places = await searchDgis({
  niche,
  city,
  country: country as 'KG' | 'KZ',
  limit,
  shouldStop: async () => fixture !== null && raw.length >= limit,
  onRaw: (json: any) => {
    for (const it of json?.result?.items ?? []) if (it?.type === 'branch') raw.push(it);
  },
});
const sec = ((Date.now() - t0) / 1000).toFixed(1);

if (fixture) {
  const items = raw.slice(0, 10);
  writeFileSync(fixture, JSON.stringify({ meta: { code: 200 }, result: { total: items.length, items } }, null, 1));
  console.log(`fixture: ${items.length} items -> ${fixture}`);
}
const withPhone = places.filter((p) => p.phones.length).length;
console.log(`places=${places.length} withPhone=${withPhone} time=${sec}s`);
for (const p of places.slice(0, 5)) console.log(JSON.stringify(p));
