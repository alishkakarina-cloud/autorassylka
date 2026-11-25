import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient, createTestUser, deleteTestUser, withRetry } from "./helpers/supabase";

vi.setConfig({ testTimeout: 30000, hookTimeout: 60000 });

type U = { id: string; client: SupabaseClient };

const baseSearch = (ownerId: string, extra: Record<string, unknown> = {}) => ({
  owner_id: ownerId,
  niche: "кофейня",
  country: "KG",
  city: "Бишкек",
  sources: ["2gis"],
  max_leads: 20,
  ...extra,
});

describe("searches / leads / businesses RLS", () => {
  let a: U;
  let b: U;
  let expired: U;
  const businessIds: string[] = [];

  async function makeBusiness(name: string): Promise<string> {
    const res = await withRetry("biz", async () =>
      adminClient()
        .from("businesses")
        .insert({ name, country: "KG", city: "Бишкек", sources: ["2gis"] })
        .select("id")
        .single(),
    );
    if (res.error) throw res.error;
    businessIds.push(res.data.id);
    return res.data.id;
  }

  beforeAll(async () => {
    a = await createTestUser("client");
    b = await createTestUser("client");
    expired = await createTestUser("client");
    const { error } = await adminClient()
      .from("profiles")
      .update({ access_until: new Date(Date.now() - 86400000).toISOString() })
      .eq("id", expired.id);
    if (error) throw error;
  }, 60000);

  afterAll(async () => {
    for (const u of [a, b, expired]) if (u) await deleteTestUser(u.id);
    if (businessIds.length) await adminClient().from("businesses").delete().in("id", businessIds);
  });

  it("клиент A вставляет поиск, клиент B его не видит", async () => {
    const ins = await withRetry("ins", async () =>
      a.client.from("searches").insert(baseSearch(a.id)).select("id, status").single(),
    );
    expect(ins.error).toBeNull();
    expect(ins.data?.status).toBe("queued");
    const seenByB = await withRetry("selB", async () => b.client.from("searches").select("id").eq("id", ins.data!.id));
    expect(seenByB.data).toEqual([]);
    const seenByA = await withRetry("selA", async () => a.client.from("searches").select("id").eq("id", ins.data!.id));
    expect(seenByA.data?.length).toBe(1);
  });

  it("клиент не может задать status или found_count", async () => {
    const r1 = await withRetry("st", async () => a.client.from("searches").insert(baseSearch(a.id, { status: "done" })));
    expect(r1.error).not.toBeNull();
    const r2 = await withRetry("fc", async () => a.client.from("searches").insert(baseSearch(a.id, { found_count: 5 })));
    expect(r2.error).not.toBeNull();
  });

  it("check: max_leads 1001 и sources только instagram отклоняются", async () => {
    const r1 = await withRetry("ml", async () => a.client.from("searches").insert(baseSearch(a.id, { max_leads: 1001 })));
    expect(r1.error).not.toBeNull();
    const r2 = await withRetry("ig", async () => a.client.from("searches").insert(baseSearch(a.id, { sources: ["instagram"] })));
    expect(r2.error).not.toBeNull();
  });

  it("клиент не может вставлять в leads и businesses напрямую", async () => {
    const rb = await withRetry("insB", async () =>
      a.client.from("businesses").insert({ name: "Хак", country: "KG" }),
    );
    expect(rb.error).not.toBeNull();
    const bid = await makeBusiness("Для теста вставки лида");
    const rl = await withRetry("insL", async () => a.client.from("leads").insert({ owner_id: a.id, business_id: bid }));
    expect(rl.error).not.toBeNull();
  });

  it("лид A на бизнес X: A видит X через my_leads и businesses, B не видит", async () => {
    const x = await makeBusiness("Кофейня X");
    const { error } = await adminClient().from("leads").insert({ owner_id: a.id, business_id: x });
    expect(error).toBeNull();

    const viewA = await withRetry("vA", async () => a.client.from("my_leads").select("business_id, name").eq("business_id", x));
    expect(viewA.data?.length).toBe(1);
    const bizA = await withRetry("bA", async () => a.client.from("businesses").select("id").eq("id", x));
    expect(bizA.data?.length).toBe(1);

    const viewB = await withRetry("vB", async () => b.client.from("my_leads").select("business_id").eq("business_id", x));
    expect(viewB.data).toEqual([]);
    const bizB = await withRetry("bB", async () => b.client.from("businesses").select("id").eq("id", x));
    expect(bizB.data).toEqual([]);
  });

  it("lead_quota_left считает лиды текущего месяца", async () => {
    const q = await createTestUser("client");
    try {
      const admin = adminClient();
      await admin.from("profiles").update({ max_leads_month: 3 }).eq("id", q.id);
      const ids = [await makeBusiness("Q1"), await makeBusiness("Q2"), await makeBusiness("Q3")];
      const lastMonth = new Date();
      lastMonth.setUTCMonth(lastMonth.getUTCMonth() - 1, 1);
      const rows = [
        { owner_id: q.id, business_id: ids[0], created_at: new Date().toISOString() },
        { owner_id: q.id, business_id: ids[1], created_at: new Date().toISOString() },
        { owner_id: q.id, business_id: ids[2], created_at: lastMonth.toISOString() },
      ];
      const { error } = await admin.from("leads").insert(rows);
      expect(error).toBeNull();
      const own = await withRetry("q", async () => q.client.rpc("lead_quota_left", { p_owner: q.id }));
      expect(own.data).toBe(1);
      const svc = await withRetry("qs", async () => admin.rpc("lead_quota_left", { p_owner: q.id }));
      expect(svc.data).toBe(1);
      const other = await withRetry("qo", async () => b.client.rpc("lead_quota_left", { p_owner: q.id }));
      expect(other.data).toBe(0);
    } finally {
      await deleteTestUser(q.id);
    }
  });

  it("filters: не объект или больше 4 КБ отклоняется", async () => {
    const r1 = await withRetry("f1", async () => a.client.from("searches").insert(baseSearch(a.id, { filters: [] })));
    expect(r1.error).not.toBeNull();
    const big = { x: "я".repeat(10000) };
    const r2 = await withRetry("f2", async () => a.client.from("searches").insert(baseSearch(a.id, { filters: big })));
    expect(r2.error).not.toBeNull();
    const r3 = await withRetry("f3", async () => a.client.from("searches").insert(baseSearch(a.id, { filters: { min_rating: 4 } })));
    expect(r3.error).toBeNull();
  });

  it("не больше 3 активных поисков на пользователя", async () => {
    const c = await createTestUser("client");
    try {
      for (let i = 0; i < 3; i++) {
        const r = await withRetry("cap" + i, async () => c.client.from("searches").insert(baseSearch(c.id)));
        expect(r.error).toBeNull();
      }
      const r4 = await withRetry("cap4", async () => c.client.from("searches").insert(baseSearch(c.id)));
      expect(r4.error).not.toBeNull();
      expect(r4.error?.message).toContain("Слишком много активных поисков");
      await adminClient().from("searches").update({ status: "done" }).eq("owner_id", c.id).limit(1);
      const { data } = await adminClient().from("searches").select("id").eq("owner_id", c.id).eq("status", "done");
      expect(data?.length).toBeGreaterThan(0);
    } finally {
      await deleteTestUser(c.id);
    }
  });

  it("клиент с истёкшим доступом не может вставить поиск", async () => {
    const r = await withRetry("exp", async () => expired.client.from("searches").insert(baseSearch(expired.id)));
    expect(r.error).not.toBeNull();
  });
});
