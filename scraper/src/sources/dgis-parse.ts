import type { RawPlace } from '../types';

type Obj = Record<string, any>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** Домен сайта 2ГИС по локали карточки (ru_KG → 2gis.kg). */
function domainFromLocale(locale: unknown): string {
  const cc = typeof locale === 'string' ? locale.split('_')[1]?.toLowerCase() : undefined;
  return cc ? `2gis.${cc}` : '2gis.kg';
}

/**
 * Разбор ответа каталожного API 2ГИС (catalog.api.2gis.*\/3.0/items[/byid]),
 * который вызывает сам сайт. Возвращает только карточки организаций (type=branch).
 */
export function parseDgisItems(json: unknown, domain?: string): RawPlace[] {
  const items = isObj(json) && isObj(json.result) ? json.result.items : undefined;
  if (!Array.isArray(items) || items.length === 0) return [];

  let recognised = 0;
  const out: RawPlace[] = [];
  for (const it of items) {
    if (!isObj(it)) continue;
    const rawId = str(it.id);
    const name = str(it.name) ?? str(it.name_ex?.primary);
    if (!rawId || !name) continue;
    recognised++;
    if (it.type !== undefined && it.type !== 'branch') continue;
    const sourceId = rawId.split('_')[0];
    if (!/^\d+$/.test(sourceId)) continue;

    const phones: string[] = [];
    let website: string | undefined;
    let email: string | undefined;
    let instagram: string | undefined;
    const whatsapp: string[] = [];
    for (const g of Array.isArray(it.contact_groups) ? it.contact_groups : []) {
      for (const c of Array.isArray(g?.contacts) ? g.contacts : []) {
        if (!isObj(c)) continue;
        switch (c.type) {
          case 'phone': {
            const v = str(c.value) ?? str(c.text);
            if (v && !phones.includes(v)) phones.push(v);
            break;
          }
          case 'whatsapp': {
            const m = String(c.url ?? c.value ?? '').match(/wa\.me\/(\d{8,15})/);
            if (m) whatsapp.push('+' + m[1]);
            break;
          }
          case 'website':
            // value — редирект link.2gis.ru, настоящий адрес в url/text.
            website ??= str(c.url) ?? str(c.text);
            break;
          case 'email':
            email ??= str(c.value) ?? str(c.text);
            break;
          case 'instagram':
            instagram ??= str(c.url) ?? str(c.value) ?? str(c.text);
            break;
        }
      }
    }
    for (const w of whatsapp) if (!phones.includes(w)) phones.push(w);

    const rubrics: Obj[] = Array.isArray(it.rubrics) ? it.rubrics : [];
    const category = str((rubrics.find((r) => r?.kind === 'primary') ?? rubrics[0])?.name);
    const admDiv: Obj[] = Array.isArray(it.adm_div) ? it.adm_div : [];
    const city = str(admDiv.find((a) => a?.type === 'city')?.name);
    const lat = typeof it.point?.lat === 'number' ? it.point.lat : undefined;
    const lng = typeof it.point?.lon === 'number' ? it.point.lon : undefined;
    const r = it.reviews;
    const ratingRaw = Number(r?.general_rating);
    const rating = Number.isFinite(ratingRaw) && ratingRaw >= 1 && ratingRaw <= 5 ? ratingRaw : undefined;
    const cnt = Number(r?.general_review_count);
    const reviewsCount = Number.isInteger(cnt) && cnt >= 0 ? cnt : undefined;

    out.push({
      source: '2gis',
      sourceId,
      url: `https://${domain ?? domainFromLocale(it.locale)}/firm/${sourceId}`,
      name,
      category,
      address: str(it.address_name),
      city,
      lat,
      lng,
      phones,
      website,
      email,
      instagram,
      rating,
      reviewsCount,
    });
  }
  if (recognised === 0) throw new Error('2ГИС: не удалось разобрать выдачу');
  return out;
}

export type ByidOutcome = { kind: 'ok'; places: RawPlace[] } | { kind: 'skip' } | { kind: 'blocked' };

const CAPTCHA_RE = /captcha|капч|are you a robot|подтвердите, что вы не робот/i;

/** Ответ /3.0/items/byid на клик по карточке: годен / пропустить карточку / блокировка. */
export function classifyByid(status: number, body: string, domain?: string): ByidOutcome {
  if (status === 403 || status === 429) return { kind: 'blocked' };
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return CAPTCHA_RE.test(body) ? { kind: 'blocked' } : { kind: 'skip' };
  }
  const hasItems = isObj(json) && isObj(json.result) && Array.isArray(json.result.items);
  if (!hasItems && CAPTCHA_RE.test(body)) return { kind: 'blocked' };
  if (status !== 200) return { kind: 'skip' };
  try {
    const places = parseDgisItems(json, domain);
    return places.length ? { kind: 'ok', places } : { kind: 'skip' };
  } catch {
    return { kind: 'skip' };
  }
}

/** Счётчик пропущенных карточек: подряд ≥ max неудач — выдача не разбирается (общий для источников). */
export function createSkipTracker(max = 5, message = '2ГИС: не удалось разобрать выдачу') {
  let streak = 0;
  let skipped = 0;
  return {
    ok() {
      streak = 0;
    },
    fail() {
      skipped++;
      streak++;
      if (streak >= max) throw new Error(message);
    },
    get skipped() {
      return skipped;
    },
  };
}
