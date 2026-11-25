import type { RawPlace } from '../types';

/**
 * Разбор HTML Google Карт (лента результатов и панель места) без DOM-библиотек:
 * опираемся на стабильные атрибуты (role, href /maps/place/, aria-label, data-item-id),
 * а не на обфусцированные классы.
 *
 * Идентификатор места (placeId) — «feature id» Google вида `0x…:0x…` из токена `!1s…`
 * в URL места. Он есть в каждой ссылке ленты и в адресе открытой панели, в отличие
 * от ChIJ-токена (`!19s…`), который бывает не всегда.
 */

export const GOOGLE_PARSE_ERROR = 'Google Карты: не удалось разобрать выдачу';

export interface GoogleListItem {
  name: string;
  url: string;
  placeId: string;
  rating?: number;
  reviewsCount?: number;
  category?: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
    const k = e.toLowerCase();
    if (k in ENTITIES) return ENTITIES[k];
    if (k.startsWith('#x')) return String.fromCodePoint(parseInt(k.slice(2), 16));
    if (k.startsWith('#')) return String.fromCodePoint(parseInt(k.slice(1), 10));
    return m;
  });
}

const clean = (s: string | undefined) => {
  const v = s === undefined ? '' : decodeEntities(s).replace(/\s+/g, ' ').trim();
  return v || undefined;
};
const stripTags = (s: string) => clean(s.replace(/<[^>]*>/g, ' '));

/** Значение атрибута из текста открывающего тега. */
function attr(tag: string, name: string): string | undefined {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`, 'i'));
  return m ? decodeEntities(m[1]) : undefined;
}

/** Все открывающие теги, у которых есть атрибут с подходящим значением. */
function tagsWithAttr(html: string, name: string, value: RegExp): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<[a-z][a-z0-9]*\s[^>]*>/gi)) {
    const v = attr(m[0], name);
    if (v !== undefined && value.test(v)) out.push(m[0]);
  }
  return out;
}

/** Текст элемента, начинающегося с открывающего тега tag (до первого закрывающего того же имени). */
function textAfter(html: string, tag: string): string | undefined {
  const i = html.indexOf(tag);
  if (i < 0) return undefined;
  const tn = tag.match(/^<([a-z0-9]+)/i)?.[1] ?? 'div';
  const end = html.indexOf(`</${tn}>`, i + tag.length);
  return stripTags(html.slice(i + tag.length, end < 0 ? undefined : end));
}

export function placeIdFromUrl(url: string): string | undefined {
  return url.match(/!1s(0x[0-9a-f]+:0x[0-9a-f]+)/i)?.[1]?.toLowerCase();
}

/** Координаты места из URL: `!3d<lat>!4d<lng>` (точка места), иначе `@lat,lng` (центр карты). */
export function coordsFromUrl(url: string): { lat: number; lng: number } | undefined {
  const m = url.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/) ?? url.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (!m) return undefined;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return undefined;
  return { lat, lng };
}

/** «4,5-звездочные Отзывов: 1 365» / «4.5 stars 1,365 Reviews». */
export function parseRatingLabel(label: string): { rating?: number; reviewsCount?: number } {
  const out: { rating?: number; reviewsCount?: number } = {};
  const r = label.match(/(\d(?:[.,]\d)?)/);
  if (r) {
    const v = Number(r[1].replace(',', '.'));
    if (v >= 1 && v <= 5) out.rating = v;
  }
  const c = label.match(/(?:Отзыв\S*|reviews?)\s*:?\s*([\d\s.,  ]+)/i) ?? label.match(/([\d\s.,  ]+)\s*(?:отзыв\S*|reviews?)/i);
  if (c) {
    const n = Number(c[1].replace(/\D/g, ''));
    if (Number.isInteger(n) && c[1].replace(/\D/g, '')) out.reviewsCount = n;
  }
  return out;
}

/**
 * Карточки ленты результатов поиска (role="feed" → role="article").
 * Нет ленты или она пуста → []; карточки есть, но ни одна не разобрана → ошибка.
 */
export function parseGoogleList(html: string): GoogleListItem[] {
  const feedAt = html.search(/<div\s[^>]*role="feed"/i);
  if (feedAt < 0) return [];
  const chunks = html.slice(feedAt).split(/<div\s[^>]*role="article"/i).slice(1);
  if (chunks.length === 0) return [];
  const out: GoogleListItem[] = [];
  const seen = new Set<string>();
  for (const chunk of chunks) {
    const link = tagsWithAttr(chunk, 'href', /\/maps\/place\//)[0];
    if (!link) continue;
    const href = attr(link, 'href')!;
    const placeId = placeIdFromUrl(href);
    const name = clean(attr(link, 'aria-label')) ?? textAfter(chunk, link);
    if (!placeId || !name || seen.has(placeId)) continue;
    seen.add(placeId);
    const item: GoogleListItem = { name, url: href.replace(/\?.*$/, ''), placeId };

    const rimg = tagsWithAttr(chunk, 'aria-label', /звезд|stars?/i)[0];
    if (rimg) Object.assign(item, parseRatingLabel(attr(rimg, 'aria-label')!));

    // Категория — первая строка-«span» в блоке под рейтингом: <span><span>Кофейня</span></span>.
    const cat = chunk.match(/<span><span>([^<]{2,60})<\/span><\/span>/);
    if (cat) {
      const c = clean(cat[1]);
      if (c && !/[·]/.test(c)) item.category = c;
    }
    out.push(item);
  }
  if (out.length === 0) throw new Error(GOOGLE_PARSE_ERROR);
  return out;
}

/**
 * Панель места: имя, телефон, сайт, адрес, категория, рейтинг.
 * Координаты и placeId — из URL открытой панели (второй аргумент), если он передан.
 */
export function parseGooglePlace(html: string, url?: string): Partial<RawPlace> {
  const out: Partial<RawPlace> = { source: 'google' };

  const h1s = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => stripTags(m[1])).filter(Boolean) as string[];
  const name = h1s.filter((h) => !/^(Результаты|Results)$/i.test(h)).pop();
  if (name) out.name = name;

  const phones: string[] = [];
  for (const t of tagsWithAttr(html, 'data-item-id', /^phone:tel:/)) {
    const label = clean(attr(t, 'aria-label')?.replace(/^[^:]*:\s*/, ''));
    const tel = attr(t, 'data-item-id')!.slice('phone:tel:'.length);
    const v = label && /\d/.test(label) ? label : tel;
    if (v && !phones.includes(v)) phones.push(v);
  }
  out.phones = phones;

  const site = tagsWithAttr(html, 'data-item-id', /^authority$/)[0];
  const href = site && attr(site, 'href');
  if (href && /^https?:\/\//i.test(href)) out.website = href;

  const addr = tagsWithAttr(html, 'data-item-id', /^address$/)[0];
  const address = addr && clean(attr(addr, 'aria-label')?.replace(/^[^:]*:\s*/, ''));
  if (address) out.address = address;

  const catTag = tagsWithAttr(html, 'jsaction', /\.category(;|$)/)[0];
  const category = catTag && textAfter(html, catTag);
  if (category) out.category = category;

  const rimg = tagsWithAttr(html, 'aria-label', /звезд|stars?/i)[0];
  if (rimg) Object.assign(out, parseRatingLabel(attr(rimg, 'aria-label')!));

  if (url) {
    const id = placeIdFromUrl(url);
    if (id) out.sourceId = id;
    const c = coordsFromUrl(url);
    if (c) {
      out.lat = c.lat;
      out.lng = c.lng;
    }
  }
  return out;
}

const SORRY_RE = /unusual traffic|необычный трафик|our systems have detected|не робот|not a robot/i;

/** Страница «sorry» / капча Google. */
export function isGoogleBlocked(url: string, html: string): boolean {
  if (/google\.[a-z.]+\/sorry\//i.test(url)) return true;
  if (/recaptcha|g-recaptcha/i.test(html) && SORRY_RE.test(html)) return true;
  return /<title>[^<]*(sorry|unusual traffic)/i.test(html);
}

const NO_RESULTS_RE = /Ничего не найдено|Не удалось найти|No results found|Google Maps can't find|Google Карты не могут найти/i;

/** Текст страницы — «ничего не найдено» по запросу. */
export function isGoogleNoResults(text: string): boolean {
  return NO_RESULTS_RE.test(text);
}

type Contact = Pick<Partial<RawPlace>, 'phones' | 'address' | 'website'>;

/** Та же карточка, что и предыдущая (телефоны + адрес совпали, и они не пустые) — признак устаревшей панели. */
export function sameContacts(a: Contact | undefined, b: Contact): boolean {
  if (!a) return false;
  const pa = (a.phones ?? []).join('|');
  const pb = (b.phones ?? []).join('|');
  if (!pa && !a.address) return false;
  return pa === pb && (a.address ?? '') === (b.address ?? '');
}

/** Подряд ≥ max открытых мест без телефона, адреса и сайта — разметка панели изменилась. */
export function createEmptyPlaceTracker(max = 5) {
  let streak = 0;
  return {
    check(p: Contact) {
      const empty = !(p.phones && p.phones.length) && !p.address && !p.website;
      streak = empty ? streak + 1 : 0;
      if (streak >= max) throw new Error(GOOGLE_PARSE_ERROR);
    },
  };
}
