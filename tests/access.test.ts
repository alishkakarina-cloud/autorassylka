import { describe, it, expect } from "vitest";
import { accessState } from "@/lib/access";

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
