import { z } from "zod";
import type { Database } from "@/lib/supabase/types";

export type MyLead = Database["public"]["Views"]["my_leads"]["Row"];

export const PAGE_SIZE = 50;
export const EXPORT_LIMIT = 10000;

const flag = z.enum(["1", "0"]).optional().catch(undefined);

/** Параметры из адресной строки. Некорректное значение просто отбрасывается. */
export const leadsQuerySchema = z.object({
  search: z.string().uuid().optional().catch(undefined),
  q: z.string().trim().min(1).max(100).optional().catch(undefined),
  hasPhone: flag,
  hasWhatsapp: flag,
  hasEmail: flag,
  hasWebsite: flag,
  hasInstagram: flag,
  ratingMin: z.coerce.number().min(1).max(5).optional().catch(undefined),
  /** Минимальная ИИ-оценка 0–10. */
  aiMin: z.coerce.number().int().min(0).max(10).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(100000).catch(1).default(1),
});

export type LeadsQuery = z.infer<typeof leadsQuerySchema>;

/** searchParams Next (значение может быть массивом) → первое значение. */
export function parseLeadsQuery(raw: Record<string, string | string[] | undefined> | URLSearchParams): LeadsQuery {
  const obj: Record<string, string | undefined> = {};
  const get = (k: string) => {
    if (raw instanceof URLSearchParams) return raw.get(k) ?? undefined;
    const v = raw[k];
    return Array.isArray(v) ? v[0] : v;
  };
  for (const k of ["search", "q", "hasPhone", "hasWhatsapp", "hasEmail", "hasWebsite", "hasInstagram", "ratingMin", "aiMin", "page"]) {
    obj[k] = get(k);
  }
  return leadsQuerySchema.parse(obj);
}

type Filterable<T> = {
  eq(col: string, v: unknown): T;
  ilike(col: string, v: string): T;
  not(col: string, op: string, v: unknown): T;
  is(col: string, v: null): T;
  gte(col: string, v: number): T;
  or(f: string): T;
};

export function escapeLike(v: string): string {
  return v.replace(/[\\%_]/g, (c) => "\\" + c);
}

/** Одни и те же фильтры для списка и выгрузки. */
export function applyLeadFilters<T extends Filterable<T>>(query: T, f: LeadsQuery): T {
  let q = query;
  if (f.search) q = q.eq("search_id", f.search);
  if (f.q) q = q.ilike("name", `%${escapeLike(f.q)}%`);
  const has = (col: string, v: "1" | "0" | undefined) => {
    if (v === "1") q = q.not(col, "is", null);
    else if (v === "0") q = q.is(col, null);
  };
  has("phone", f.hasPhone);
  has("email", f.hasEmail);
  has("website", f.hasWebsite);
  has("instagram", f.hasInstagram);
  if (f.hasWhatsapp === "1") q = q.eq("phone_is_mobile", true);
  else if (f.hasWhatsapp === "0") q = q.or("phone_is_mobile.is.null,phone_is_mobile.eq.false");
  if (f.ratingMin !== undefined) q = q.gte("rating", f.ratingMin);
  if (f.aiMin !== undefined) q = q.gte("ai_score", f.aiMin);
  return q;
}

const SOURCE_NAMES: Record<string, string> = {
  "2gis": "2ГИС",
  google: "Google",
  instagram: "Instagram",
  website: "Сайт",
};

export function sourcesLabel(sources: string[] | null): string {
  return (sources ?? []).map((s) => SOURCE_NAMES[s] ?? s).join(", ");
}

const HEADERS = [
  "Название", "Категория", "Город", "Адрес", "Телефон", "WhatsApp", "Email", "Сайт",
  "Instagram", "Подписчики", "Рейтинг", "Отзывы", "Источники", "Добавлен", "Оценка ИИ", "Чем занимается", "Почему такая оценка", "Первая фраза",
];

/** Досье ИИ из jsonb: только строки, всё остальное — пусто. */
export function aiSummary(v: unknown): { activity: string; size: string; reason: string; pto_signals: string[] } {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const str = (x: unknown) => (typeof x === "string" ? x : "");
  return {
    activity: str(o.activity),
    size: str(o.size),
    reason: str(o.reason),
    pto_signals: Array.isArray(o.pto_signals) ? o.pto_signals.filter((x): x is string => typeof x === "string") : [],
  };
}

function cell(value: string | number | null | undefined, isPhone = false): string {
  let s = value === null || value === undefined ? "" : String(value);
  // Телефон вида «+996 555 123» — безопасное число, префикс ему не нужен.
  const safePhone = isPhone && /^\+\d{6,15}$/.test(s);
  // Для Excel: ="+996555123456" — иначе номер превращается в число.
  if (safePhone) return `"=""${s}"""`;
  if (!safePhone && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[;"\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function toCsv(rows: MyLead[]): string {
  const lines = rows.map((r) =>
    [
      cell(r.name), cell(r.category), cell(r.city), cell(r.address), cell(r.phone, true),
      cell(r.phone_is_mobile ? "да" : ""), cell(r.email), cell(r.website), cell(r.instagram),
      cell(r.instagram_followers), cell(r.rating), cell(r.reviews_count), cell(sourcesLabel(r.sources)),
      cell(r.created_at ? r.created_at.slice(0, 10) : ""),
      cell(r.ai_score), cell(aiSummary(r.ai_summary).activity), cell(aiSummary(r.ai_summary).reason), cell(r.ai_hook),
    ].join(";"),
  );
  return "\uFEFF" + [HEADERS.join(";"), ...lines].join("\r\n");
}
