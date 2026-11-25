import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30000, hookTimeout: 60000 });
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient, createTestUser, deleteTestUser, withRetry } from "./helpers/supabase";

type U = { id: string; client: SupabaseClient };

async function insertRow(u: U, label = "Тест") {
  return withRetry("insert", async () =>
    u.client.from("wa_accounts").insert({ owner_id: u.id, label }).select("id").maybeSingle(),
  );
}

async function clearRows(ownerId: string) {
  await withRetry("clear", async () => adminClient().from("wa_accounts").delete().eq("owner_id", ownerId));
}

describe("wa_accounts RLS", () => {
  let a: U;
  let b: U;
  let expired: U;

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
  });

  it("лимит 1: первая строка вставляется, вторая — ошибка RLS", async () => {
    await clearRows(a.id);
    const first = await insertRow(a);
    expect(first.error).toBeNull();
    expect(first.data?.id).toBeTruthy();
    const second = await insertRow(a, "Второй");
    expect(second.error).not.toBeNull();
    const { count } = await adminClient()
      .from("wa_accounts")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", a.id);
    expect(count).toBe(1);
  });

  it("пакетная вставка двух строк не обходит лимит", async () => {
    await clearRows(a.id);
    const res = await withRetry("bulk", async () =>
      a.client.from("wa_accounts").insert([
        { owner_id: a.id, label: "1" },
        { owner_id: a.id, label: "2" },
      ]),
    );
    expect(res.error).not.toBeNull();
    const { count } = await adminClient()
      .from("wa_accounts")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", a.id);
    expect(count).toBe(0);
  });

  it("клиент не может вставить строку с чужим owner_id или своим статусом/лимитом", async () => {
    await clearRows(a.id);
    const foreign = await withRetry("foreign", async () =>
      a.client.from("wa_accounts").insert({ owner_id: b.id, label: "x" }),
    );
    expect(foreign.error).not.toBeNull();
    const forged = await withRetry("forged", async () =>
      a.client.from("wa_accounts").insert({ owner_id: a.id, label: "x", status: "connected", daily_limit: 500 }),
    );
    expect(forged.error).not.toBeNull();
  });

  it("клиент B не видит строку клиента A", async () => {
    await clearRows(a.id);
    const ins = await insertRow(a);
    expect(ins.error).toBeNull();
    const { data } = await withRetry("select as B", async () =>
      b.client.from("wa_accounts").select("id").eq("owner_id", a.id),
    );
    expect(data).toEqual([]);
    const own = await withRetry("select as A", async () => a.client.from("wa_accounts").select("id"));
    expect(own.data?.map((r) => r.id)).toEqual([ins.data!.id]);
  });

  it("клиент не может менять status/daily_limit своей строки", async () => {
    await clearRows(a.id);
    const ins = await insertRow(a);
    const id = ins.data!.id;
    await withRetry("update", async () =>
      a.client.from("wa_accounts").update({ status: "connected", daily_limit: 500 }).eq("id", id),
    );
    const { data } = await adminClient().from("wa_accounts").select().eq("id", id).single();
    expect(data?.status).toBe("pending");
    expect(data?.daily_limit).toBe(50);
  });

  it("клиент не может удалить свою строку напрямую", async () => {
    await clearRows(a.id);
    const ins = await insertRow(a);
    const id = ins.data!.id;
    await withRetry("delete", async () => a.client.from("wa_accounts").delete().eq("id", id));
    const { data } = await adminClient().from("wa_accounts").select("id").eq("id", id);
    expect(data).toHaveLength(1);
  });

  it("слот освобождается после удаления service_role; строка failed слот не занимает", async () => {
    await clearRows(a.id);
    const ins = await insertRow(a);
    expect(ins.error).toBeNull();
    await adminClient().from("wa_accounts").delete().eq("id", ins.data!.id);
    const again = await insertRow(a);
    expect(again.error).toBeNull();

    await adminClient().from("wa_accounts").update({ status: "failed" }).eq("id", again.data!.id);
    const slots = await withRetry("slots", async () => a.client.rpc("wa_slots_left"));
    expect(slots.data).toBe(1);
    const third = await insertRow(a);
    expect(third.error).toBeNull();
  });

  it("два параллельных «Попробовать снова» из failed не превышают лимит", async () => {
    await clearRows(a.id);
    const admin = adminClient();
    const { data: rows, error } = await withRetry("insert failed", async () =>
      admin
        .from("wa_accounts")
        .insert([
          { owner_id: a.id, label: "f1", status: "failed" },
          { owner_id: a.id, label: "f2", status: "failed" },
        ])
        .select("id"),
    );
    expect(error).toBeNull();
    // одна попытка без повторов: важна именно одновременность двух запросов
    const results = await Promise.all(
      rows!.map(async (r) =>
        admin.from("wa_accounts").update({ status: "pending" }).eq("id", r.id).eq("status", "failed").select("id"),
      ),
    );
    expect(results.filter((r) => !r.error && r.data?.length).length).toBe(1);
    const { count } = await withRetry("count", async () =>
      admin
        .from("wa_accounts")
        .select("id", { count: "exact", head: true })
        .eq("owner_id", a.id)
        .neq("status", "failed"),
    );
    expect(count).toBe(1);
  });

  it("лимит занят: строку failed всё равно можно удалить (путь removeWaAccount)", async () => {
    await clearRows(a.id);
    const admin = adminClient();
    const { data: rows, error } = await withRetry("insert", async () =>
      admin
        .from("wa_accounts")
        .insert([
          { owner_id: a.id, label: "ok", status: "connected" },
          { owner_id: a.id, label: "bad", status: "failed" },
        ])
        .select("id, status"),
    );
    expect(error).toBeNull();
    const failed = rows!.find((r) => r.status === "failed")!;
    const res = await withRetry("remove", async () =>
      admin
        .from("wa_accounts")
        .update({ status: "disconnected", delete_requested: true })
        .eq("id", failed.id)
        .select("id"),
    );
    expect(res.error).toBeNull();
    expect(res.data).toHaveLength(1);
  });

  it("клиент с истёкшим доступом не может вставить строку", async () => {
    const res = await insertRow(expired);
    expect(res.error).not.toBeNull();
  });
});
