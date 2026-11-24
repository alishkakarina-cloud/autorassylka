import { describe, it, expect } from "vitest";
import { clientSchema } from "@/lib/validation/client";

const valid = {
  email: "client@example.com",
  full_name: "Иван Петров",
  tariff_name: "Старт",
  max_leads_month: 1000,
  max_messages_day: 100,
  max_wa_accounts: 2,
  max_email_accounts: 3,
  access_until: "2026-12-31",
};

describe("clientSchema", () => {
  it("валидный объект проходит", () => {
    expect(clientSchema.safeParse(valid).success).toBe(true);
  });
  it("max_wa_accounts: 51 — ошибка", () => {
    expect(clientSchema.safeParse({ ...valid, max_wa_accounts: 51 }).success).toBe(false);
  });
  it("email: 'abc' — ошибка", () => {
    expect(clientSchema.safeParse({ ...valid, email: "abc" }).success).toBe(false);
  });
  it("access_until: null проходит", () => {
    expect(clientSchema.safeParse({ ...valid, access_until: null }).success).toBe(true);
  });
  it("access_until: не дата — ошибка", () => {
    expect(clientSchema.safeParse({ ...valid, access_until: "завтра" }).success).toBe(false);
  });
  it("дробные и отрицательные лимиты — ошибка", () => {
    expect(clientSchema.safeParse({ ...valid, max_leads_month: 1.5 }).success).toBe(false);
    expect(clientSchema.safeParse({ ...valid, max_messages_day: -1 }).success).toBe(false);
  });
  it("пустое имя и слишком большие лимиты — ошибка", () => {
    expect(clientSchema.safeParse({ ...valid, full_name: "" }).success).toBe(false);
    expect(clientSchema.safeParse({ ...valid, max_leads_month: 100001 }).success).toBe(false);
    expect(clientSchema.safeParse({ ...valid, max_messages_day: 10001 }).success).toBe(false);
    expect(clientSchema.safeParse({ ...valid, max_email_accounts: 51 }).success).toBe(false);
  });
});
