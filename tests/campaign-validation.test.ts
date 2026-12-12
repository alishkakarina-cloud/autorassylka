import { describe, expect, it } from "vitest";
import { campaignSchema, makeCampaignSchema } from "@/lib/validation/campaign";
import { campaignStatusLabel } from "@/lib/campaign";

const valid = {
  name: "Кофейни Бишкека",
  channel: "whatsapp",
  both_mode: "both",
  search_ids: [],
  lead_filters: { hasPhone: true, notContacted: true },
  wa_template: "{Привет|Здравствуйте}, {название}!",
  email_subject: null,
  email_template: null,
  country: "KG",
  days: [1, 2, 3, 4, 5],
  hour_from: 10,
  hour_to: 19,
  wa_delay_min: 60,
  wa_delay_max: 180,
  email_delay_min: 60,
  email_delay_max: 120,
  start_at: null,
};

const msgs = (input: unknown) => {
  const r = emailOn.safeParse(input);
  return r.success ? [] : r.error.issues.map((i) => i.message);
};

const emailOn = makeCampaignSchema(true);

describe("campaignSchema", () => {
  it("при выключенной почте отклоняет email и both", () => {
    const off = makeCampaignSchema(false);
    const e = { ...valid, channel: "email", wa_template: null, email_subject: "Идея", email_template: "Привет" };
    const r1 = off.safeParse(e);
    expect(r1.success ? [] : r1.error.issues.map((i) => i.message)).toContain("Почта сейчас недоступна");
    const r2 = off.safeParse({ ...valid, channel: "both", email_subject: "Идея", email_template: "Привет" });
    expect(r2.success).toBe(false);
    expect(off.safeParse(valid).success).toBe(true);
  });
  it("валидная кампания проходит", () => {
    expect(campaignSchema.safeParse(valid).success).toBe(true);
  });
  it("notContacted и фильтры поиска сохраняются", () => {
    const r = campaignSchema.parse({ ...valid, lead_filters: { ratingMin: 4, notContacted: true } });
    expect(r.lead_filters).toEqual({ ratingMin: 4, notContacted: true });
  });
  it("нет шаблона WhatsApp при канале whatsapp — ошибка", () => {
    expect(msgs({ ...valid, wa_template: "  " }).join("|")).toContain("Напишите текст сообщения для WhatsApp");
    expect(campaignSchema.safeParse({ ...valid, wa_template: null }).success).toBe(false);
  });
  it("для канала email нужны тема и текст письма", () => {
    const e = { ...valid, channel: "email", wa_template: null };
    expect(emailOn.safeParse(e).success).toBe(false);
    expect(msgs({ ...e, email_template: "Привет", email_subject: "" })).toContain("Укажите тему письма");
    expect(emailOn.safeParse({ ...e, email_template: "Привет, {название}", email_subject: "Идея" }).success).toBe(true);
  });
  it("канал both требует оба шаблона", () => {
    expect(emailOn.safeParse({ ...valid, channel: "both" }).success).toBe(false);
  });
  it("битый шаблон — текст ошибки из validateTemplate", () => {
    expect(msgs({ ...valid, wa_template: "Привет, {имя}" }).join("|")).toContain("Неизвестная переменная {имя}");
    expect(msgs({ ...valid, wa_template: "{а|б" }).join("|")).toContain("Не закрыта фигурная скобка");
  });
  it("шаблон длиннее 2000 символов — ошибка, тема длиннее 150 — ошибка", () => {
    expect(campaignSchema.safeParse({ ...valid, wa_template: "а".repeat(2001) }).success).toBe(false);
    const e = { ...valid, channel: "email", email_template: "ok", email_subject: "а".repeat(151) };
    expect(emailOn.safeParse(e).success).toBe(false);
  });
  it("wa_delay_min: 30 — «Пауза не меньше 60 секунд»", () => {
    expect(msgs({ ...valid, wa_delay_min: 30 })).toContain("Пауза не меньше 60 секунд");
  });
  it("максимальные паузы не меньше значений по умолчанию", () => {
    expect(msgs({ ...valid, wa_delay_max: 100 })).toContain("Пауза не меньше 180 секунд");
    expect(msgs({ ...valid, email_delay_max: 100 })).toContain("Пауза не меньше 120 секунд");
  });
  it("max меньше min — ошибка", () => {
    expect(msgs({ ...valid, wa_delay_min: 300, wa_delay_max: 200 }).join("|")).toContain("не меньше минимальной");
  });
  it("hour_to <= hour_from — ошибка", () => {
    expect(msgs({ ...valid, hour_from: 10, hour_to: 10 }).join("|")).toContain("Конец окна должен быть позже начала");
    expect(campaignSchema.safeParse({ ...valid, hour_from: 12, hour_to: 9 }).success).toBe(false);
  });
  it("границы часов: hour_from 24 и hour_to 0 — ошибка, 0–24 ок", () => {
    expect(campaignSchema.safeParse({ ...valid, hour_from: 24, hour_to: 24 }).success).toBe(false);
    expect(campaignSchema.safeParse({ ...valid, hour_from: 0, hour_to: 0 }).success).toBe(false);
    expect(campaignSchema.safeParse({ ...valid, hour_from: 0, hour_to: 24 }).success).toBe(true);
  });
  it("дни: пустой, 0, 8 — ошибка; дубли схлопываются", () => {
    expect(campaignSchema.safeParse({ ...valid, days: [] }).success).toBe(false);
    expect(campaignSchema.safeParse({ ...valid, days: [0] }).success).toBe(false);
    expect(campaignSchema.safeParse({ ...valid, days: [8] }).success).toBe(false);
    expect(campaignSchema.parse({ ...valid, days: [3, 1, 3] }).days).toEqual([1, 3]);
  });
  it("страна не из списка и пустое название — ошибка", () => {
    expect(campaignSchema.safeParse({ ...valid, country: "FR" }).success).toBe(false);
    expect(campaignSchema.safeParse({ ...valid, name: "  " }).success).toBe(false);
  });
  it("search_ids: не uuid и больше 20 — ошибка", () => {
    expect(campaignSchema.safeParse({ ...valid, search_ids: ["abc"] }).success).toBe(false);
    const many = Array.from({ length: 21 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    expect(campaignSchema.safeParse({ ...valid, search_ids: many }).success).toBe(false);
  });
  it("start_at: дата ISO или null; мусор — ошибка", () => {
    expect(campaignSchema.safeParse({ ...valid, start_at: "2026-12-01T05:00:00.000Z" }).success).toBe(true);
    expect(campaignSchema.safeParse({ ...valid, start_at: "завтра" }).success).toBe(false);
  });
});

describe("campaignStatusLabel", () => {
  it.each([
    ["draft", "Черновик"],
    ["scheduled", "Запланирована"],
    ["running", "Идёт"],
    ["paused", "На паузе"],
    ["done", "Завершена"],
    ["cancelled", "Отменена"],
  ])("%s → %s", (s, l) => {
    expect(campaignStatusLabel(s)).toBe(l);
  });
  it("неизвестный статус возвращается как есть", () => {
    expect(campaignStatusLabel("weird")).toBe("weird");
  });
});

describe("lead_filters.minAiScore", () => {
  it("сохраняется 0–10 и отклоняет 11", () => {
    expect(campaignSchema.parse({ ...valid, lead_filters: { minAiScore: 6 } }).lead_filters).toEqual({ minAiScore: 6 });
    expect(campaignSchema.safeParse({ ...valid, lead_filters: { minAiScore: 11 } }).success).toBe(false);
  });
});
