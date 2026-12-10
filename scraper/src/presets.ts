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

/** Общий отсев для всех строительных ниш: магазины, недвижимость, ремонт квартир и т.п. */
const BUILD_EXCLUDE = [
  'магазин', 'стройматериал', 'строительные материалы', 'рынок', 'гипермаркет', 'супермаркет',
  'аренда', 'прокат', 'риелтор', 'риэлтор', 'агентство недвижимости', 'недвижимост',
  'мебел', 'окна', 'двери', 'сантехни', 'плитк', 'ламинат', 'обои', 'натяжн', 'жалюзи',
  'дизайн интерьера', 'ремонт квартир', 'ремонт телефон', 'автосервис', 'шиномонтаж',
  'банк', 'школ', 'курсы', 'учебн', 'кафе', 'ресторан', 'аптек', 'салон',
];
const buildExclude = (extra: string[] = []) => new RegExp([...BUILD_EXCLUDE, ...extra].join('|'), 'i');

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
    exclude: buildExclude(),
  },
  {
    // Субподрядчики по сетям: у них свои акты скрытых работ и исполнительная документация.
    label: 'инженерные сети и электромонтаж (ПТО)',
    queries: [
      'монтаж инженерных сетей',
      'электромонтажная компания',
      'монтаж отопления и водоснабжения компания',
      'монтаж вентиляции и кондиционирования',
      'наружные инженерные сети',
    ],
    queries2gis: ['монтаж инженерных сетей', 'электромонтажные работы'],
    exclude: buildExclude(['электрик', 'по вызову', 'генератор', 'товары для', 'канализац', 'оборудовани']),
  },
  {
    label: 'металлоконструкции и фасады (ПТО)',
    queries: [
      'монтаж металлоконструкций',
      'фасадные работы',
      'вентилируемые фасады',
      'кровельные работы компания',
    ],
    queries2gis: ['металлоконструкции', 'фасадные работы'],
    exclude: buildExclude(['интерьер', 'оптовая продажа', 'кровельные материалы', 'профнастил', 'ворота', 'навес', 'ремонт помещ']),
  },
  {
    label: 'дорожное строительство (ПТО)',
    queries: [
      'дорожно-строительная компания',
      'асфальтирование дорог',
      'дорожные работы',
      'асфальтобетонный завод',
    ],
    queries2gis: ['дорожно-строительные работы', 'асфальтирование'],
    exclude: buildExclude(['канализац', 'автовышк', 'камнеобработ', 'грузоперевоз', 'эвакуатор', 'такси']),
  },
  {
    label: 'проектирование и технадзор (ПТО)',
    queries: [
      'проектная организация',
      'технический надзор строительство',
      'инжиниринговая компания строительство',
      'проектирование зданий',
    ],
    queries2gis: ['проектные организации', 'технический надзор'],
    exclude: buildExclude(['оценщик', 'оценк', 'дтп', 'интерьер', 'ландшафт', 'дизайнер']),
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
