// Ручная проверка источника Google Карты.
// npx tsx scripts/smoke-google.ts [ниша] [город] [ISO2] [limit] [--fixtures папка]
// С --fixtures сохраняет урезанный HTML ленты и двух первых мест (google-list.html, google-place-1/2.html).
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { searchGoogle } from '../src/sources/google';

const args = process.argv.slice(2);
const fi = args.indexOf('--fixtures');
const dir = fi >= 0 ? args.splice(fi, 2)[1] : null;
const [niche = 'кофейня', city = 'Бишкек', country = 'KG', limitS = '10'] = args;
const limit = Number(limitS);

/** Отрезать блок отзывов (имена и тексты пользователей): всё с первого отзыва. */
const cutReviews = (html: string) => {
  const i = html.search(/<[^>]*data-review-id=/i);
  return i < 0 ? html : html.slice(0, i);
};

/** Урезать HTML: без отзывов, скриптов, стилей, svg, картинок и служебных атрибутов. */
const trim = (html: string) =>
  cutReviews(html)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<svg[\s\S]*?<\/svg>/gi, '')
    .replace(/<img[^>]*>/gi, '')
    .replace(/\s(jslog|style|data-callout-id|vet|jsan|jstcache)="[^"]*"/gi, '')
    .replace(/\sjsaction="([^"]*)"/gi, (m, v: string) => (/\.category/.test(v) ? m : ''))
    .replace(/<div[^>]*>\s*<\/div>/gi, '')
    .replace(/<div[^>]*>\s*<\/div>/gi, '');

let places = 0;
const t0 = Date.now();
const res = await searchGoogle({
  niche,
  city,
  country,
  limit,
  shouldStop: async () => false,
  onRaw: (kind, html, url) => {
    if (!dir) return;
    if (kind === 'list') writeFileSync(join(dir, 'google-list.html'), trim(html));
    else if (places < 2) writeFileSync(join(dir, `google-place-${++places}.html`), `<!-- url: ${url} -->\n` + trim(html));
  },
});
const sec = ((Date.now() - t0) / 1000).toFixed(1);
const withPhone = res.filter((p) => p.phones.length).length;
console.log(`places=${res.length} withPhone=${withPhone} time=${sec}s`);
for (const p of res.slice(0, 5)) console.log(JSON.stringify(p));
