import { describe, it, expect } from "vitest";
import { accessState, guardDecision, type Profile } from "@/lib/access";

const now = new Date("2026-11-24T12:00:00Z");
const day = 86400000;

describe("accessState", () => {
  it("клиент без срока — ok", () => {
    expect(accessState({ role: "client", is_blocked: false, access_until: null }, now)).toBe("ok");
  });
  it("срок вчера — expired", () => {
    const d = new Date(now.getTime() - day).toISOString();
    expect(accessState({ role: "client", is_blocked: false, access_until: d }, now)).toBe("expired");
  });
  it("срок завтра — ok", () => {
    const d = new Date(now.getTime() + day).toISOString();
    expect(accessState({ role: "client", is_blocked: false, access_until: d }, now)).toBe("ok");
  });
  it("заблокирован — blocked, даже со сроком в будущем", () => {
    const d = new Date(now.getTime() + day).toISOString();
    expect(accessState({ role: "client", is_blocked: true, access_until: d }, now)).toBe("blocked");
  });
  it("админ с истёкшим сроком — ok", () => {
    const d = new Date(now.getTime() - day).toISOString();
    expect(accessState({ role: "admin", is_blocked: false, access_until: d }, now)).toBe("ok");
  });
});

describe("guardDecision", () => {
  const mk = (o: Partial<Profile>): Profile =>
    ({ id: "1", email: "a@b.c", full_name: null, role: "client", tariff_name: null,
      max_leads_month: 0, max_messages_day: 0, max_wa_accounts: 0, max_email_accounts: 0,
      access_until: null, is_blocked: false, created_at: "", ...o }) as Profile;
  const past = new Date(now.getTime() - day).toISOString();

  it("нет профиля -> /login", () => {
    expect(guardDecision(null, now, false)).toBe("/login");
  });
  it("клиент с истёкшим сроком -> /no-access", () => {
    expect(guardDecision(mk({ access_until: past }), now, false)).toBe("/no-access");
  });
  it("клиент в админской зоне -> /app", () => {
    expect(guardDecision(mk({}), now, true)).toBe("/app");
  });
  it("админ в админской зоне -> ok", () => {
    expect(guardDecision(mk({ role: "admin" }), now, true)).toBe("ok");
  });
  it("заблокированный админ -> /no-access", () => {
    expect(guardDecision(mk({ role: "admin", is_blocked: true }), now, true)).toBe("/no-access");
  });
});
