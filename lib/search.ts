import type { Database } from "@/lib/supabase/types";

export type SearchRow = Database["public"]["Tables"]["searches"]["Row"];
export type SearchStatus = "queued" | "running" | "done" | "failed" | "cancelled";

/** Сколько поиск может стоять «в очереди», пока не решим, что сборщик не отвечает. */
export const SEARCH_QUEUED_TIMEOUT_MS = 2 * 60 * 1000;

const LABELS: Record<SearchStatus, string> = {
  queued: "В очереди",
  running: "Идёт сбор",
  done: "Готово",
  failed: "Ошибка",
  cancelled: "Отменён",
};

export function searchStatusLabel(status: string): string {
  return LABELS[status as SearchStatus] ?? status;
}

/** Сборщик не отвечает, если поиск стоит в очереди дольше этого. */
export const SEARCH_UNAVAILABLE_MS = 40 * 60 * 1000;

/** Instagram пока не подключён администратором (сессии у сборщика нет) — чекбокс в форме выключен. */
export const INSTAGRAM_ENABLED = false;

export type SearchHint = "waiting" | "scraper-unavailable" | null;

export function searchHint(row: Pick<SearchRow, "status" | "created_at">, now: Date): SearchHint {
  if (row.status !== "queued" || !row.created_at) return null;
  const age = now.getTime() - new Date(row.created_at).getTime();
  if (age > SEARCH_UNAVAILABLE_MS) return "scraper-unavailable";
  return age > SEARCH_QUEUED_TIMEOUT_MS ? "waiting" : null;
}

export const SOURCE_LABELS: Record<string, string> = {
  google: "Google Карты",
  "2gis": "2ГИС",
  instagram: "Instagram",
};

export const COUNTRY_LABELS: Record<string, string> = {
  KG: "Кыргызстан",
  KZ: "Казахстан",
  RU: "Россия",
  UZ: "Узбекистан",
  AE: "ОАЭ",
  TR: "Турция",
  US: "США",
  DE: "Германия",
};

export type Tri = "any" | "yes" | "no";
export const triToBool = (t: Tri): boolean | undefined => (t === "yes" ? true : t === "no" ? false : undefined);
export const boolToTri = (b: boolean | undefined): Tri => (b === true ? "yes" : b === false ? "no" : "any");

export function isActive(status: string): boolean {
  return status === "queued" || status === "running";
}

/** Человеческий текст про фильтры для карточки. */
export function describeFilters(f: unknown): string[] {
  const o = (f && typeof f === "object" ? f : {}) as Record<string, unknown>;
  const out: string[] = [];
  if (typeof o.ratingMin === "number") out.push(`рейтинг от ${o.ratingMin}`);
  if (typeof o.ratingMax === "number") out.push(`рейтинг до ${o.ratingMax}`);
  if (typeof o.reviewsMin === "number") out.push(`отзывов от ${o.reviewsMin}`);
  if (typeof o.reviewsMax === "number") out.push(`отзывов до ${o.reviewsMax}`);
  const tri: [string, string][] = [
    ["hasWebsite", "сайт"],
    ["hasPhone", "телефон"],
    ["hasEmail", "email"],
    ["hasInstagram", "Instagram"],
    ["hasWhatsapp", "WhatsApp"],
  ];
  for (const [k, l] of tri) {
    if (o[k] === true) out.push(`${l}: есть`);
    if (o[k] === false) out.push(`${l}: нет`);
  }
  return out;
}

const SAFE_ERROR_PREFIXES = ["2ГИС: ", "Google Карты: ", "Доступ клиента закончился", "Сбор прерван"];

/** Текст ошибки для клиента: свои русские сообщения показываем как есть, остальное — общая фраза. */
export function searchErrorText(error: string | null): string {
  if (error && SAFE_ERROR_PREFIXES.some((p) => error.startsWith(p))) return error;
  return "Сбор не удался. Попробуйте повторить позже.";
}
