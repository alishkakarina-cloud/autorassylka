import { describe, expect, it } from "vitest";
import { applyLeadFilters, leadsQuerySchema, toCsv, type MyLead } from "@/lib/leads";

const base: MyLead = {
  lead_id: "1", owner_id: "o", search_id: null, lead_status: "new", notes: null,
  created_at: "2026-11-25T23:30:00Z", business_id: "b", name: "Кофе", category: "Кафе", address: "ул. 1",
  city: "Бишкек", country: "KG", phone: "+996555", phone_is_mobile: true, email: null, website: null,
  instagram: null, instagram_followers: 120, rating: 4.5, reviews_count: 10, sources: ["2gis", "google"],
  ai_score: null, ai_summary: null, ai_hook: null, ai_researched_at: null,
};

describe("toCsv", () => {
  it("начинается с BOM и русского заголовка", () => {
    const csv = toCsv([]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("Название;Категория;Город;Адрес;Телефон;WhatsApp;Email;Сайт;Instagram;Подписчики;Рейтинг;Отзывы;Источники;Добавлен;Оценка ИИ;Чем занимается;Почему такая оценка;Первая фраза");
  });
  it("экранирует ; и кавычки", () => {
    const csv = toCsv([{ ...base, name: 'Кофе; "Хаус"' }]);
    expect(csv).toContain('"Кофе; ""Хаус"""');
  });
  it("экранирует переводы строк", () => {
    expect(toCsv([{ ...base, address: "a\nb" }])).toContain('"a\nb"');
  });
  it("защищает от формул", () => {
    const csv = toCsv([{ ...base, name: '=HYPERLINK("http://x")' }]);
    expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(toCsv([{ ...base, name: "@a" }])).toContain("'@a");
  });
  it("WhatsApp, источники и дата", () => {
    const row = toCsv([base]).split("\r\n")[1];
    expect(row).toBe('Кофе;Кафе;Бишкек;ул. 1;"=""+996555""";да;;;;120;4.5;10;2ГИС, Google;2026-11-25;;;;');
  });
});

describe("leadsQuerySchema", () => {
  it("отбрасывает page=0 и мусорный search", () => {
    const r = leadsQuerySchema.parse({ page: "0", search: "abc" });
    expect(r.page).toBe(1);
    expect(r.search).toBeUndefined();
  });
  it("принимает нормальные значения", () => {
    const id = "6f1b2c3d-1111-4222-8333-444455556666";
    const r = leadsQuerySchema.parse({ search: id, page: "3", hasWhatsapp: "1", ratingMin: "4", q: "кофе" });
    expect(r).toMatchObject({ search: id, page: 3, hasWhatsapp: "1", ratingMin: 4, q: "кофе" });
  });
  it("игнорирует лишнее в hasPhone и слишком длинный q", () => {
    const r = leadsQuerySchema.parse({ hasPhone: "x", q: "a".repeat(101), ratingMin: "9" });
    expect(r.hasPhone).toBeUndefined();
    expect(r.q).toBeUndefined();
    expect(r.ratingMin).toBeUndefined();
  });
});

describe("formula guard for phone", () => {
  const phone = (p: string) => toCsv([{ ...base, phone: p }]).split("\r\n")[1].split(";")[4];
  it("нормальный телефон — формула для Excel", () => expect(phone("+996555123456")).toBe('"=""+996555123456"""'));
  it.each(["+1+2", "+abc", "+12 3"])("%s получает префикс", (p) => expect(phone(p)).toBe("'" + p));
  it("защита от таба и CR в начале", () => {
    expect(toCsv([{ ...base, name: "\tx" }])).toContain("'\tx");
    expect(toCsv([{ ...base, name: "\rx" }])).toContain('"\'\rx"');
  });
});

describe("applyLeadFilters like-escape", () => {
  const run = (q: string) => {
    let got = "";
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const m: any = {
      eq: () => m, not: () => m, is: () => m, gte: () => m, or: () => m,
      ilike: (_c: string, v: string) => ((got = v), m),
    };
    applyLeadFilters(m, leadsQuerySchema.parse({ q }));
    return got;
  };
  it("экранирует % и _", () => {
    expect(run("50%")).toBe("%50\\%%");
    expect(run("a_b")).toBe("%a\\_b%");
  });
});

describe("ИИ-досье в выгрузке и фильтре", () => {
  it("оценка, чем занимается, причина и зацепка в конце строки", () => {
    const row = toCsv([{ ...base, ai_score: 8, ai_hook: "Видел ваш ЖК.", ai_summary: { activity: "Застройщик", reason: "Много объектов", size: "medium", pto_signals: [] } }]).split("\r\n")[1];
    expect(row.endsWith(";8;Застройщик;Много объектов;Видел ваш ЖК.")).toBe(true);
  });
  it("aiMin из адресной строки: 0–10, мусор отбрасывается", () => {
    expect(leadsQuerySchema.parse({ aiMin: "6" }).aiMin).toBe(6);
    expect(leadsQuerySchema.parse({ aiMin: "11" }).aiMin).toBeUndefined();
    expect(leadsQuerySchema.parse({ aiMin: "x" }).aiMin).toBeUndefined();
  });
  it("aiMin → gte(ai_score)", () => {
    const calls: unknown[][] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const m: any = {};
    for (const k of ["eq", "not", "is", "gte", "or", "ilike"]) m[k] = (...a: unknown[]) => (calls.push([k, ...a]), m);
    applyLeadFilters(m, leadsQuerySchema.parse({ aiMin: "6" }));
    expect(calls).toContainEqual(["gte", "ai_score", 6]);
  });
});
