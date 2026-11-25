import { describe, expect, it } from "vitest";
import { leadsQuerySchema, toCsv, type MyLead } from "@/lib/leads";

const base: MyLead = {
  lead_id: "1", owner_id: "o", search_id: null, lead_status: "new", notes: null,
  created_at: "2026-11-25T23:30:00Z", business_id: "b", name: "Кофе", category: "Кафе", address: "ул. 1",
  city: "Бишкек", country: "KG", phone: "+996555", phone_is_mobile: true, email: null, website: null,
  instagram: null, instagram_followers: 120, rating: 4.5, reviews_count: 10, sources: ["2gis", "google"],
};

describe("toCsv", () => {
  it("начинается с BOM и русского заголовка", () => {
    const csv = toCsv([]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("Название;Категория;Город;Адрес;Телефон;WhatsApp;Email;Сайт;Instagram;Подписчики;Рейтинг;Отзывы;Источники;Добавлен");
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
    expect(row).toBe("Кофе;Кафе;Бишкек;ул. 1;+996555;да;;;;120;4.5;10;2ГИС, Google;2026-11-25");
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
