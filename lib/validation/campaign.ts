import { z } from "zod";
import { EMAIL_DISABLED_MESSAGE, EMAIL_ENABLED } from "@/lib/channels";
import { validateTemplate } from "@/lib/template";
import { COUNTRY_CODES, filtersSchema } from "@/lib/validation/search";

/** Минимальные паузы между сообщениями, секунды. Клиент может только увеличить. */
export const DELAY_DEFAULTS = {
  wa_delay_min: 60,
  wa_delay_max: 180,
  email_delay_min: 60,
  email_delay_max: 120,
} as const;

export const TEMPLATE_MAX = 2000;
export const SUBJECT_MAX = 150;

export const leadFiltersSchema = filtersSchema.and(z.object({
  notContacted: z.boolean().optional(),
  /** Только компании с ИИ-оценкой не ниже (0–10). */
  minAiScore: z.number().int().min(0, "Оценка от 0 до 10").max(10, "Оценка от 0 до 10").optional(),
}));

const delay = (min: number) =>
  z
    .number("Укажите паузу числом")
    .int("Пауза — целое число секунд")
    .min(min, `Пауза не меньше ${min} секунд`)
    .max(86400, "Пауза не больше суток");

const searchIds = z.array(z.string().uuid("Некорректный поиск")).max(20, "Можно выбрать не больше 20 поисков");

/** Кому: из каких поисков, фильтры, каналы. */
export const recipientsSchema = z.object({
  channel: z.enum(["whatsapp", "email", "both"], "Выберите канал").refine(
    (c) => EMAIL_ENABLED || c === "whatsapp",
    EMAIL_DISABLED_MESSAGE,
  ),
  both_mode: z.enum(["both", "wa_first"]).default("both"),
  search_ids: searchIds,
  lead_filters: leadFiltersSchema,
});
export type RecipientsInput = z.infer<typeof recipientsSchema>;

const uniqueSorted = (a: number[]) => [...new Set(a)].sort((x, y) => x - y);

export function makeCampaignSchema(emailEnabled: boolean) {
  return z
  .object({
    name: z.string().trim().min(1, "Дайте кампании название").max(100, "Название — не длиннее 100 символов"),
    channel: z.enum(["whatsapp", "email", "both"], "Выберите канал"),
    both_mode: z.enum(["both", "wa_first"]).default("both"),
    search_ids: searchIds,
    lead_filters: leadFiltersSchema,
    wa_template: z.string().max(TEMPLATE_MAX, `Текст — не длиннее ${TEMPLATE_MAX} символов`).nullish(),
    email_subject: z.string().max(SUBJECT_MAX, `Тема — не длиннее ${SUBJECT_MAX} символов`).nullish(),
    email_template: z.string().max(TEMPLATE_MAX, `Текст — не длиннее ${TEMPLATE_MAX} символов`).nullish(),
    country: z.enum(COUNTRY_CODES, "Выберите страну из списка"),
    days: z
      .array(z.number().int().min(1, "Дни — от 1 до 7").max(7, "Дни — от 1 до 7"))
      .min(1, "Выберите хотя бы один день недели")
      .transform(uniqueSorted),
    hour_from: z.number().int("Час — целое число").min(0, "Начало — от 0 до 23").max(23, "Начало — от 0 до 23"),
    hour_to: z.number().int("Час — целое число").min(1, "Конец — от 1 до 24").max(24, "Конец — от 1 до 24"),
    wa_delay_min: delay(DELAY_DEFAULTS.wa_delay_min),
    wa_delay_max: delay(DELAY_DEFAULTS.wa_delay_max),
    email_delay_min: delay(DELAY_DEFAULTS.email_delay_min),
    email_delay_max: delay(DELAY_DEFAULTS.email_delay_max),
    start_at: z.string().datetime({ offset: true, message: "Некорректная дата старта" }).nullable().default(null),
  })
  .superRefine((v, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    const usesWa = v.channel === "whatsapp" || v.channel === "both";
    const usesEmail = v.channel === "email" || v.channel === "both";
    if (usesEmail && !emailEnabled) issue("channel", EMAIL_DISABLED_MESSAGE);

    const checkTpl = (path: string, text: string | null | undefined, empty: string) => {
      if (!text || text.trim() === "") return issue(path, empty);
      const r = validateTemplate(text);
      if (!r.ok) issue(path, r.error);
    };
    if (usesWa) checkTpl("wa_template", v.wa_template, "Напишите текст сообщения для WhatsApp");
    if (usesEmail) {
      checkTpl("email_subject", v.email_subject, "Укажите тему письма");
      checkTpl("email_template", v.email_template, "Напишите текст письма");
    }

    if (v.hour_to <= v.hour_from) issue("hour_to", "Конец окна должен быть позже начала");
    if (v.wa_delay_max < v.wa_delay_min) issue("wa_delay_max", "Максимальная пауза должна быть не меньше минимальной");
    if (v.email_delay_max < v.email_delay_min) {
      issue("email_delay_max", "Максимальная пауза должна быть не меньше минимальной");
    }
  });
}

export const campaignSchema = makeCampaignSchema(EMAIL_ENABLED);

export type CampaignInput = z.infer<typeof campaignSchema>;
