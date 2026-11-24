import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient, createTestUser, deleteTestUser } from "./helpers/supabase";

describe("profiles RLS", () => {
  let a: { id: string; client: SupabaseClient };
  let b: { id: string; client: SupabaseClient };
  let admin: { id: string; client: SupabaseClient };

  beforeAll(async () => {
    a = await createTestUser("client");
    b = await createTestUser("client");
    admin = await createTestUser("admin");
  }, 60000);

  afterAll(async () => {
    for (const u of [a, b, admin]) if (u) await deleteTestUser(u.id);
  });

  it("client A не видит профиль client B", async () => {
    const { data } = await a.client.from("profiles").select().eq("id", b.id);
    expect(data).toEqual([]);
  });

  it("client не может поднять себе role/лимиты", { timeout: 30000 }, async () => {
    await a.client.from("profiles").update({ role: "admin", max_wa_accounts: 99 }).eq("id", a.id);
    const { data } = await adminClient().from("profiles").select().eq("id", a.id).single();
    expect(data?.role).toBe("client");
    expect(data?.max_wa_accounts).toBe(1);
  });

  it("admin видит всех", async () => {
    const { data } = await admin.client.from("profiles").select();
    const ids = (data ?? []).map((p) => p.id);
    expect(ids).toContain(a.id);
    expect(ids).toContain(b.id);
  });
});
