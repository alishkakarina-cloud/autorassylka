import { normalizeName } from './normalize';
import type { RawPlace } from './types';

/**
 * Готовые «умные» ниши. Клиент выбирает одну кнопку, а сборщик ищет
 * сразу по нескольким запросам и выкидывает явно не те места.
 */
export interface NichePreset {
  /** Подпись кнопки в кабинете (она же текст ниши в поиске). */
  label: string;
  /** Что реально ищем на картах — по очереди, пока не наберём нужное число. */
  queries: string[];
  /** Для 2ГИС — меньше запросов: он быстрее показывает капчу на частые поиски. */
  queries2gis?: string[];
  /** Если название или рубрика содержит одно из этих слов — место не берём. */
  exclude: RegExp;
}

export const PRESETS: NichePreset[] = [
  {
    label: 'строительные компании (ПТО)',
    queries: [
      'строительная компания',
      'застройщик',
      'генеральный подрядчик',
      'строительно-монтажная компания',
      'проектно-строительная компания',
      'монолитные работы',
    ],
    queries2gis: ['строительные компании', 'застройщики'],
    exclude: new RegExp(
      [
        'магазин', 'стройматериал', 'строительные материалы', 'рынок', 'гипермаркет', 'супермаркет',
        'аренда', 'прокат', 'риелтор', 'риэлтор', 'агентство недвижимости', 'недвижимост',
        'мебел', 'окна', 'двери', 'сантехни', 'плитк', 'ламинат', 'обои', 'натяжн', 'жалюзи',
        'дизайн интерьера', 'ремонт квартир', 'ремонт телефон', 'автосервис', 'шиномонтаж',
        'банк', 'школ', 'курсы', 'учебн', 'кафе', 'ресторан', 'аптек', 'салон',
      ].join('|'),
      'i',
    ),
  },
];

export function findPreset(niche: string): NichePreset | null {
  const n = normalizeName(niche);
  return PRESETS.find((p) => normalizeName(p.label) === n) ?? null;
}

export function isExcluded(p: Pick<RawPlace, 'name' | 'category'>, preset: NichePreset): boolean {
  return preset.exclude.test(`${p.name ?? ''} ${p.category ?? ''}`);
}

type Opts = {
  niche: string;
  limit: number;
  shouldStop?: () => Promise<boolean>;
  onProgress?: (n: number) => void;
};

/**
 * Обёртка над источником: ищет по всем запросам пресета по очереди,
 * убирает дубли (по sourceId) и лишние места, останавливается, набрав limit.
 */
export function withPreset<O extends Opts>(fn: (o: O) => Promise<RawPlace[]>, preset: NichePreset, queries = preset.queries) {
  return async (opts: O): Promise<RawPlace[]> => {
    const out = new Map<string, RawPlace>();
    for (const q of queries) {
      if (out.size >= opts.limit) break;
      if (opts.shouldStop && (await opts.shouldStop())) break;
      const base = out.size;
      let raw: RawPlace[];
      try {
        raw = await fn({
          ...opts,
          niche: q,
          limit: opts.limit - base,
          onProgress: (n: number) => opts.onProgress?.(base + n),
        });
      } catch (e) {
        // Источник отказал на следующем запросе (капча, сбой) — отдаём то, что уже собрали.
        if (out.size > 0) break;
        throw e;
      }
      for (const r of raw) {
        if (out.size >= opts.limit) break;
        if (out.has(r.sourceId) || isExcluded(r, preset)) continue;
        out.set(r.sourceId, r);
      }
      opts.onProgress?.(out.size);
    }
    return [...out.values()];
  };
}
