import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient, createTestUser, deleteTestUser, withRetry } from "./helpers/supabase";

vi.setConfig({ testTimeout: 30000, hookTimeout: 60000 });

type U = { id: string; client: SupabaseClient };

describe("inbox schema RLS", () => {
  let a: U;
  let b: U;
  let adm: U;
  let emailAcc: string;
  let emailAccB: string;
  let inA: string;

  beforeAll(async () => {
    a = await createTestUser("client");
    b = await createTestUser("client");
    adm = await createTestUser("admin");
    const admin = adminClient();
    const mk = async (owner: string) => {
      const r = await withRetry("mb", async () =>
        admin
          .from("email_accounts")
          .insert({
            owner_id: owner,
            from_name: "Тест",
            from_email: "test@example.com",
            smtp_host: "smtp.example.com",
            smtp_port: 587,
            smtp_secure: false,
            smtp_user: "test@example.com",
            smtp_password_enc: "aXY=.dGFn.Y2lwaGVy",
          })
          .select("id")
          .single(),
      );
      if (r.error) throw r.error;
      return r.data.id as string;
    };
    emailAcc = await mk(a.id);
    emailAccB = await mk(b.id);
    const rows = [
      { owner_id: a.id, channel: "email", email_account_id: emailAcc, direction: "in", counterpart: "x@example.com", body: "Привет 1", status: "received" },
      { owner_id: a.id, channel: "email", email_account_id: emailAcc, direction: "in", counterpart: "x@example.com", body: "Привет 2", status: "received" },
      { owner_id: a.id, channel: "email", email_account_id: emailAcc, direction: "out", counterpart: "x@example.com", body: "Ответ", status: "sent" },
      { owner_id: a.id, channel: "email", email_account_id: emailAcc, direction: "in", counterpart: "y@example.com", body: "Другой", status: "received" },
      { owner_id: b.id, channel: "email", email_account_id: emailAccB, direction: "in", counterpart: "z@example.com", body: "Чужое", status: "received" },
    ];
    const ins = await withRetry("seed", async () => admin.from("inbox_messages").insert(rows).select("id, owner_id, body"));
    if (ins.error) throw ins.error;
    inA = ins.data.find((r) => r.body === "Привет 1")!.id;
  }, 60000);

  afterAll(async () => {
    for (const u of [a, b, adm]) if (u) await deleteTestUser(u.id);
  });

  it("клиент видит только свои сообщения", async () => {
    const mine = await withRetry("sel", async () => a.client.from("inbox_messages").select("id, owner_id"));
    expect(mine.error).toBeNull();
    expect(mine.data).toHaveLength(4);
    expect(mine.data!.every((r) => r.owner_id === a.id)).toBe(true);
    const theirs = await withRetry("selB", async () => b.client.from("inbox_messages").select("id"));
    expect(theirs.data).toHaveLength(1);
  });

  it("исходящий ответ: можно, статус queued; входящий/чужой/чужой ящик нельзя", async () => {
    const out = await withRetry("out", async () =>
      a.client
        .from("inbox_messages")
        .insert({ owner_id: a.id, channel: "email", email_account_id: emailAcc, direction: "out", counterpart: "x@example.com", subject: "Re", body: "Спасибо" })
        .select("status, provider_id")
        .single(),
    );
    expect(out.error).toBeNull();
    expect(out.data?.status).toBe("queued");

    const base = { owner_id: a.id, channel: "email", email_account_id: emailAcc, counterpart: "x@example.com", body: "q" };
    const inc = await withRetry("inc", async () => a.client.from("inbox_messages").insert({ ...base, direction: "in" }));
    expect(inc.error).not.toBeNull();
    const sent = await withRetry("sent", async () =>
      a.client.from("inbox_messages").insert({ ...base, direction: "out", status: "sent" }),
    );
    expect(sent.error).not.toBeNull();
    const forged = await withRetry("forged", async () =>
      a.client.from("inbox_messages").insert({ ...base, owner_id: b.id, direction: "out" }),
    );
    expect(forged.error).not.toBeNull();
    const foreignAcc = await withRetry("foreignAcc", async () =>
      a.client.from("inbox_messages").insert({ ...base, email_account_id: emailAccB, direction: "out" }),
    );
    expect(foreignAcc.error).not.toBeNull();
  });

  it("граница отправки: нужна переписка, стоп-лист блокирует", async () => {
    const mk = (counterpart: string) => ({ owner_id: a.id, channel: "email", email_account_id: emailAcc, direction: "out", counterpart, body: "Ответ" });
    const none = await withRetry("none", async () => a.client.from("inbox_messages").insert(mk("nobody@example.com")));
    expect(none.error).not.toBeNull();
    const ok = await withRetry("okThread", async () => a.client.from("inbox_messages").insert(mk("Y@Example.com")).select("counterpart, status").single());
    expect(ok.error).toBeNull();
    expect(ok.data?.counterpart).toBe("y@example.com");
    const st = await adminClient().from("stop_list").insert({ owner_id: a.id, value: "y@example.com", kind: "email", reason: "тест" });
    expect(st.error).toBeNull();
    const stopped = await withRetry("stopped", async () => a.client.from("inbox_messages").insert(mk("y@example.com")));
    expect(stopped.error).not.toBeNull();
  });

  it("read_at можно менять, body нельзя", async () => {
    const body = await withRetry("body", async () =>
      a.client.from("inbox_messages").update({ body: "Хак" }).eq("id", inA).select("id"),
    );
    expect(body.error).not.toBeNull();
    const rd = await withRetry("rd", async () =>
      a.client.from("inbox_messages").update({ read_at: new Date().toISOString() }).eq("id", inA).select("id, read_at"),
    );
    expect(rd.error).toBeNull();
    expect(rd.data).toHaveLength(1);
    expect(rd.data![0].read_at).not.toBeNull();
    const other = await withRetry("otherRd", async () =>
      b.client.from("inbox_messages").update({ read_at: new Date().toISOString() }).eq("id", inA).select("id"),
    );
    expect(other.data ?? []).toHaveLength(0);
  });

  it("inbox_threads: одна переписка на собеседника, верный unread_count", async () => {
    const th = await withRetry("th", async () =>
      a.client.from("inbox_threads").select("counterpart, unread_count, last_direction, last_body").order("counterpart"),
    );
    expect(th.error).toBeNull();
    const x = th.data!.find((r) => r.counterpart === "x@example.com")!;
    const y = th.data!.find((r) => r.counterpart === "y@example.com")!;
    expect(th.data!.filter((r) => r.counterpart === "x@example.com")).toHaveLength(1);
    expect(x.unread_count).toBe(1); // «Привет 1» прочитано в предыдущем тесте
    expect(y.unread_count).toBe(1);
    const other = await withRetry("thB", async () => b.client.from("inbox_threads").select("counterpart"));
    expect(other.data).toHaveLength(1);
  });

  it("campaign_stats / account_stats / admin_summary: изоляция", async () => {
    const own = await withRetry("cs", async () => a.client.rpc("campaign_stats", { p_owner: a.id }));
    expect(own.error).toBeNull();
    const foreign = await withRetry("csB", async () => a.client.rpc("campaign_stats", { p_owner: b.id }));
    expect(foreign.data ?? []).toHaveLength(0);

    const acc = await withRetry("as", async () => a.client.rpc("account_stats", { p_owner: a.id }));
    expect(acc.error).toBeNull();
    expect(acc.data).toHaveLength(1);
    expect(acc.data![0].kind).toBe("email");
    expect(acc.data![0].limit_today).toBe(100);
    const accForeign = await withRetry("asB", async () => a.client.rpc("account_stats", { p_owner: b.id }));
    expect(accForeign.data ?? []).toHaveLength(0);

    const asClient = await withRetry("sum", async () => a.client.rpc("admin_summary"));
    expect(asClient.error != null || (asClient.data ?? []).length === 0).toBe(true);
    const asAdmin = await withRetry("sumA", async () => adm.client.rpc("admin_summary"));
    expect(asAdmin.error).toBeNull();
    expect((asAdmin.data ?? []).length).toBeGreaterThanOrEqual(3);
    const row = asAdmin.data!.find((r: { owner_id: string }) => r.owner_id === a.id);
    expect(row.email_accounts).toBe(1);
    expect(row.replies_30d).toBe(3);
  });

  it("smtp_password_enc по-прежнему скрыт, imap-поля видны", async () => {
    const pw = await withRetry("pw", async () => a.client.from("email_accounts").select("smtp_password_enc"));
    expect(pw.error).not.toBeNull();
    const ok = await withRetry("imap", async () =>
      a.client.from("email_accounts").select("imap_host, imap_port, imap_secure, imap_enabled, imap_status, imap_error, imap_checked_at"),
    );
    expect(ok.error).toBeNull();
    expect(ok.data![0].imap_port).toBe(993);
    const uid = await withRetry("uid", async () => a.client.from("email_accounts").select("imap_last_uid"));
    expect(uid.error).not.toBeNull();
  });
});
