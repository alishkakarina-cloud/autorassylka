import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient, createTestUser, deleteTestUser, withRetry } from "./helpers/supabase";

vi.setConfig({ testTimeout: 40000, hookTimeout: 60000 });

let current: { id: string; client: SupabaseClient };
vi.mock("@/lib/access", () => ({ requireAccess: async () => ({ id: current.id }) }));
vi.mock("@/lib/supabase/server", () => ({ createServerClient: async () => current.client }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { sendReply, markThreadRead } = await import("@/app/(app)/app/inbox/actions");

type U = { id: string; client: SupabaseClient };

describe("inbox actions", () => {
  let a: U;
  let b: U;
  let waA: string;
  let mailA: string;
  let mailB: string;
  const admin = adminClient();

  const mkEmail = async (owner: string) => {
    const r = await withRetry("mb", async () =>
      admin
        .from("email_accounts")
        .insert({ owner_id: owner, from_name: "Тест", from_email: "t@example.com", smtp_host: "smtp.example.com", smtp_port: 587, smtp_secure: false, smtp_user: "t", smtp_password_enc: "aXY=.dGFn.Y2lwaGVy" })
        .select("id")
        .single(),
    );
    if (r.error) throw r.error;
    return r.data.id as string;
  };

  beforeAll(async () => {
    a = await createTestUser("client");
    b = await createTestUser("client");
    mailA = await mkEmail(a.id);
    mailB = await mkEmail(b.id);
    const w = await withRetry("wa", async () =>
      admin.from("wa_accounts").insert({ owner_id: a.id, instance_name: `t_${a.id.slice(0, 8)}`, phone: "+996555000999", status: "connected" }).select("id").single(),
    );
    if (w.error) throw w.error;
    waA = w.data.id;
    const ins = await withRetry("seed", async () =>
      admin.from("inbox_messages").insert([
        { owner_id: a.id, channel: "email", email_account_id: mailA, direction: "in", counterpart: "x@example.com", subject: "Re: Re: Цены", body: "Привет", status: "received" },
        { owner_id: a.id, channel: "whatsapp", wa_account_id: waA, direction: "in", counterpart: "+996555111222", body: "Здравствуйте", status: "received" },
        { owner_id: b.id, channel: "email", email_account_id: mailB, direction: "in", counterpart: "z@example.com", subject: "Чужое", body: "Чужое", status: "received" },
      ]),
    );
    if (ins.error) throw ins.error;
  }, 60000);

  afterAll(async () => {
    for (const u of [a, b]) if (u) await deleteTestUser(u.id);
  });

  const outs = async (owner: string) =>
    (await admin.from("inbox_messages").select("channel, counterpart, subject, body, status, email_account_id, wa_account_id").eq("owner_id", owner).eq("direction", "out")).data ?? [];

  it("ответ в почту: тема «Re: …» без дублей, аккаунт переписки, queued", async () => {
    current = a;
    expect(await sendReply({ channel: "email", counterpart: "x@example.com" }, "  Добрый день  ")).toEqual({ ok: true });
    const rows = await outs(a.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ channel: "email", subject: "Re: Цены", body: "Добрый день", status: "queued", email_account_id: mailA });
  });

  it("ответ в WhatsApp: аккаунт номера переписки", async () => {
    current = a;
    expect(await sendReply({ channel: "whatsapp", counterpart: "+996555111222" }, "Привет")).toEqual({ ok: true });
    const rows = (await outs(a.id)).filter((r) => r.channel === "whatsapp");
    expect(rows[0]).toMatchObject({ wa_account_id: waA, subject: null, status: "queued" });
  });

  it("чужая переписка (counterpart клиента A у клиента B) → «Переписка не найдена»", async () => {
    current = b;
    expect(await sendReply({ channel: "email", counterpart: "x@example.com" }, "Хак")).toEqual({ ok: false, error: "Переписка не найдена" });
    expect(await outs(b.id)).toHaveLength(0);
  });

  it("пустой/длинный текст и кривой ключ → ошибка", async () => {
    current = a;
    expect(await sendReply({ channel: "email", counterpart: "x@example.com" }, "   ")).toEqual({ ok: false, error: "Введите текст ответа" });
    const long = await sendReply({ channel: "email", counterpart: "x@example.com" }, "я".repeat(4001));
    expect(long.ok).toBe(false);
    expect(await sendReply({ channel: "sms", counterpart: "x" }, "т")).toEqual({ ok: false, error: "Переписка не найдена" });
    expect(await sendReply(null, "т")).toEqual({ ok: false, error: "Переписка не найдена" });
    expect(await outs(a.id)).toHaveLength(2);
  });

  it("отписавшийся получатель → понятная ошибка", async () => {
    current = a;
    await admin.from("stop_list").insert({ owner_id: a.id, value: "x@example.com", kind: "email", reason: "тест" });
    expect(await sendReply({ channel: "email", counterpart: "x@example.com" }, "Ещё раз")).toEqual({
      ok: false,
      error: "Получатель отписался — отправлять ему нельзя",
    });
  });

  it("markThreadRead: только своя переписка", async () => {
    current = b;
    await markThreadRead({ channel: "email", counterpart: "x@example.com" });
    const still = await admin.from("inbox_messages").select("read_at").eq("owner_id", a.id).eq("counterpart", "x@example.com").eq("direction", "in");
    expect(still.data![0].read_at).toBeNull();
    current = a;
    expect(await markThreadRead({ channel: "email", counterpart: "x@example.com" })).toEqual({ ok: true });
    const done = await admin.from("inbox_messages").select("read_at").eq("owner_id", a.id).eq("counterpart", "x@example.com").eq("direction", "in");
    expect(done.data![0].read_at).not.toBeNull();
  });
});
