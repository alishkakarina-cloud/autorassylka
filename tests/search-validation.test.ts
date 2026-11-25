import { describe, expect, it } from "vitest";
import { searchSchema } from "@/lib/validation/search";

const valid = {
  niche: "кофейня",
  country: "KG",
  city: "Бишкек",
  sources: ["2gis", "google"],
  filters: { ratingMin: 4, hasPhone: true },
  max_leads: 100,
};

describe("searchSchema", () => {
  it("валидный поиск проходит", () => {
    expect(searchSchema.safeParse(valid).success).toBe(true);
  });
  it("только instagram — ошибка", () => {
    expect(searchSchema.safeParse({ ...valid, sources: ["instagram"] }).success).toBe(false);
  });
  it("google + instagram проходит", () => {
    expect(searchSchema.safeParse({ ...valid, sources: ["google", "instagram"] }).success).toBe(true);
  });
  it.each([0, 1001])("max_leads %i — ошибка", (n) => {
    expect(searchSchema.safeParse({ ...valid, max_leads: n }).success).toBe(false);
  });
  it("ratingMin 6 — ошибка", () => {
    expect(searchSchema.safeParse({ ...valid, filters: { ratingMin: 6 } }).success).toBe(false);
  });
  it("ratingMin больше ratingMax — ошибка", () => {
    expect(searchSchema.safeParse({ ...valid, filters: { ratingMin: 4.5, ratingMax: 3.5 } }).success).toBe(false);
  });
  it("reviewsMin вне 0..100000 — ошибка", () => {
    expect(searchSchema.safeParse({ ...valid, filters: { reviewsMin: -1 } }).success).toBe(false);
    expect(searchSchema.safeParse({ ...valid, filters: { reviewsMin: 100001 } }).success).toBe(false);
  });
  it("2gis при RU — понятная ошибка", () => {
    const r = searchSchema.safeParse({ ...valid, country: "RU" });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.issues.map((i) => i.message)).toContain("2ГИС доступен только для Кыргызстана и Казахстана");
    }
  });
  it("google при RU проходит", () => {
    expect(searchSchema.safeParse({ ...valid, country: "RU", sources: ["google"] }).success).toBe(true);
  });
  it("неизвестная страна и короткая ниша — ошибка", () => {
    expect(searchSchema.safeParse({ ...valid, country: "XX" }).success).toBe(false);
    expect(searchSchema.safeParse({ ...valid, niche: "а" }).success).toBe(false);
  });
});
