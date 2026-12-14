import { z } from "zod";

export const COUNTRIES = [
  { code: "KG", label: "Кыргызстан" },
  { code: "KZ", label: "Казахстан" },
  { code: "RU", label: "Россия" },
  { code: "UZ", label: "Узбекистан" },
  { code: "AE", label: "ОАЭ" },
  { code: "TR", label: "Турция" },
  { code: "US", label: "США" },
  { code: "DE", label: "Германия" },
] as const;

export const COUNTRY_CODES = COUNTRIES.map((c) => c.code) as unknown as [string, ...string[]];

/** Страны, где работает 2ГИС. */
export const TWOGIS_COUNTRIES = ["KG", "KZ"];

export const idSchema = z.string().uuid();

export const filtersSchema = z
  .object({
    ratingMin: z.number().min(1).max(5).optional(),
    ratingMax: z.number().min(1).max(5).optional(),
    reviewsMin: z.number().int().min(0).max(100000).optional(),
    reviewsMax: z.number().int().min(0).max(100000).optional(),
    hasWebsite: z.boolean().optional(),
    hasPhone: z.boolean().optional(),
    hasEmail: z.boolean().optional(),
    hasInstagram: z.boolean().optional(),
    hasWhatsapp: z.boolean().optional(),
  })
  .refine((f) => f.ratingMin === undefined || f.ratingMax === undefined || f.ratingMin <= f.ratingMax, {
    message: "Минимальный рейтинг больше максимального",
  })
  .refine((f) => f.reviewsMin === undefined || f.reviewsMax === undefined || f.reviewsMin <= f.reviewsMax, {
    message: "Минимум отзывов больше максимума",
  });

export const searchSchema = z
  .object({
    niche: z.string().trim().min(2, "Ниша — от 2 символов").max(100, "Ниша — не длиннее 100 символов"),
    offer: z.string().trim().max(600, "Предложение — не длиннее 600 символов").optional(),
    country: z.enum(COUNTRY_CODES, "Выберите страну из списка"),
    city: z.string().trim().min(1, "Укажите город").max(100, "Город — не длиннее 100 символов"),
    sources: z.array(z.enum(["google", "2gis", "instagram"])).min(1, "Выберите источник"),
    filters: filtersSchema,
    max_leads: z.number().int("Лимит — целое число").min(1, "Лимит — от 1").max(200, "Лимит — не больше 200"),
  })
  .superRefine((v, ctx) => {
    if (!v.sources.includes("google") && !v.sources.includes("2gis")) {
      ctx.addIssue({ code: "custom", path: ["sources"], message: "Нужен хотя бы один источник: Google Карты или 2ГИС" });
    }
    if (v.sources.includes("2gis") && !TWOGIS_COUNTRIES.includes(v.country)) {
      ctx.addIssue({
        code: "custom",
        path: ["sources"],
        message: "2ГИС доступен только для Кыргызстана и Казахстана",
      });
    }
  });

export type SearchInput = z.infer<typeof searchSchema>;
