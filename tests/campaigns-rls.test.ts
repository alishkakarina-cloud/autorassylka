import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient, createTestUser, deleteTestUser, withRetry } from "./helpers/supabase";

vi.setConfig({ testTimeout: 30000, hookTimeout: 60000 });

type U = { id: string; client: SupabaseClient };

const mailbox = (ownerId: string, extra: Record<string, unknown> = {}) => ({
  owner_id: ownerId,
  from_name: "Тест",
  from_email: "test@example.com",
  smtp_host: "smtp.example.com",
  smtp_port: 587,
  smtp_secure: false,
  smtp_user: "test@example.com",
  smtp_password_enc: "aXY=.dGFn.Y2lwaGVy",
  ...extra,
});

const campaign = (ownerId: string, extra: Record<string, unknown> = {}) => ({
  owner_id: ownerId,
  name: "Тест",
  channel: "whatsapp",
  country: "KG",
  wa_template: "Привет",
  ...extra,
});

describe("campaigns schema RLS", () => {
  let a: U;
  let b: U;
  let businessId: string;
  let leadId: string;
  let campaignId: string;

  beforeAll(async () => {
    a = await createTestUser("client");
    b = await createTestUser("client");
    const admin = adminClient();
    const biz = await withRetry("biz", async () =>
      admin
        .from("businesses")
        .insert({ name: "Тест-бизнес", country: "KG", city: "Бишкек", sources: ["2gis"] })
        .select("id")
        .single(),
    );
    if (biz.error) throw biz.error;
    businessId = biz.data.id;
    const lead = await withRetry("lead", async () =>
      admin.from("leads").insert({ owner_id: a.id, business_id: businessId }).select("id").single(),
    );
    if (lead.error) throw lead.error;
    leadId = lead.data.id;
  }, 60000);

  afterAll(async () => {
    for (const u of [a, b]) if (u) await deleteTestUser(u.id);
    if (businessId) await adminClient().from("businesses").delete().eq("id", businessId);
  });

  it("почтовый ящик: вставка, скрытый пароль, изоляция, лимит", async () => {
    const ins = await withRetry("mb", async () => a.client.from("email_accounts").insert(mailbox(a.id)));
    expect(ins.error).toBeNull();
    const sel = await withRetry("sel", async () => a.client.from("email_accounts").select("id, from_email, status"));
    expect(sel.error).toBeNull();
    expect(sel.data).toHaveLength(1);
    expect(sel.data![0]).not.toHaveProperty("smtp_password_enc");
    expect(sel.data![0].status).toBe("verifying");
    const pw = await withRetry("pw", async () => a.client.from("email_accounts").select("smtp_password_enc"));
    expect(pw.error).not.toBeNull();
    const star = await withRetry("star", async () => a.client.from("email_accounts").select("*"));
    expect(star.error).not.toBeNull();
    const seenByB = await withRetry("selB", async () => b.client.from("email_accounts").select("id"));
    expect(seenByB.data).toHaveLength(0);
    const second = await withRetry("mb2", async () => a.client.from("email_accounts").insert(mailbox(a.id)));
    expect(second.error).not.toBeNull();
    const forged = await withRetry("mbF", async () => b.client.from("email_accounts").insert(mailbox(a.id)));
    expect(forged.error).not.toBeNull();
  });

  it("кампания: draft можно менять, статус и total нельзя, после running заморожена", async () => {
    const ins = await withRetry("cmp", async () =>
      a.client.from("campaigns").insert(campaign(a.id)).select("id, status").single(),
    );
    expect(ins.error).toBeNull();
    expect(ins.data?.status).toBe("draft");
    campaignId = ins.data!.id;

    const rename = await withRetry("ren", async () =>
      a.client.from("campaigns").update({ name: "Новое" }).eq("id", campaignId).select("name"),
    );
    expect(rename.error).toBeNull();
    expect(rename.data?.[0]?.name).toBe("Новое");

    const st = await withRetry("st", async () =>
      a.client.from("campaigns").update({ status: "running" }).eq("id", campaignId),
    );
    expect(st.error).not.toBeNull();
    const tot = await withRetry("tot", async () =>
      a.client.from("campaigns").update({ total: 100 }).eq("id", campaignId),
    );
    expect(tot.error).not.toBeNull();
    const runIns = await withRetry("runIns", async () =>
      a.client.from("campaigns").insert(campaign(a.id, { status: "running" })),
    );
    expect(runIns.error).not.toBeNull();

    const run = await adminClient().from("campaigns").update({ status: "running" }).eq("id", campaignId);
    expect(run.error).toBeNull();
    const frozen = await withRetry("frozen", async () =>
      a.client.from("campaigns").update({ wa_template: "Хак" }).eq("id", campaignId).select("id"),
    );
    expect(frozen.data ?? []).toHaveLength(0);
    const { data } = await adminClient().from("campaigns").select("wa_template").eq("id", campaignId).single();
    expect(data?.wa_template).toBe("Привет");

    const seenByB = await withRetry("cmpB", async () => b.client.from("campaigns").select("id"));
    expect(seenByB.data).toHaveLength(0);
  });

  it("check-ограничения кампании", async () => {
    const lowDelay = await withRetry("delay", async () =>
      a.client.from("campaigns").insert(campaign(a.id, { wa_delay_min: 30 })),
    );
    expect(lowDelay.error).not.toBeNull();
    const badHours = await withRetry("hours", async () =>
      a.client.from("campaigns").insert(campaign(a.id, { hour_from: 12, hour_to: 12 })),
    );
    expect(badHours.error).not.toBeNull();
    const badMax = await withRetry("max", async () =>
      a.client.from("campaigns").insert(campaign(a.id, { wa_delay_min: 100, wa_delay_max: 70 })),
    );
    expect(badMax.error).not.toBeNull();
    const empty = await adminClient()
      .from("campaigns")
      .insert(campaign(a.id, { status: "scheduled", wa_template: null }));
    expect(empty.error).not.toBeNull();
  });

  it("сообщения, счётчики, глобальный стоп-лист: клиенту только чтение своего", async () => {
    const admin = adminClient();
    const msg = {
      campaign_id: campaignId,
      owner_id: a.id,
      lead_id: leadId,
      channel: "whatsapp",
      to_address: "+996700000000",
      body: "Привет",
    };
    const clientIns = await withRetry("msgIns", async () => a.client.from("campaign_messages").insert(msg));
    expect(clientIns.error).not.toBeNull();
    const svc = await admin.from("campaign_messages").insert(msg);
    expect(svc.error).toBeNull();
    const own = await withRetry("msgA", async () => a.client.from("campaign_messages").select("id, status"));
    expect(own.data).toHaveLength(1);
    expect(own.data![0].status).toBe("pending");
    const other = await withRetry("msgB", async () => b.client.from("campaign_messages").select("id"));
    expect(other.data).toHaveLength(0);

    const accId = randomUUID();
    const day = new Date().toISOString().slice(0, 10);
    const row = { owner_id: a.id, account_kind: "wa", account_id: accId, day, sent: 5 };
    const usageIns = await withRetry("usIns", async () => a.client.from("usage_daily").insert(row));
    expect(usageIns.error).not.toBeNull();
    const usSvc = await admin.from("usage_daily").insert(row);
    expect(usSvc.error).toBeNull();
    const usA = await withRetry("usA", async () => a.client.from("usage_daily").select("sent"));
    expect(usA.data).toHaveLength(1);
    const usB = await withRetry("usB", async () => b.client.from("usage_daily").select("sent"));
    expect(usB.data).toHaveLength(0);

    const sentA = await withRetry("fnA", async () => a.client.rpc("messages_sent_today", { p_owner: a.id, p_day: day }));
    expect(sentA.data).toBe(5);
    const sentB = await withRetry("fnB", async () => b.client.rpc("messages_sent_today", { p_owner: a.id, p_day: day }));
    expect(sentB.data).toBe(0);

    const gIns = await withRetry("gIns", async () =>
      a.client.from("global_stop_list").insert({ value: "x@example.com", kind: "email" }),
    );
    expect(gIns.error).not.toBeNull();
    const gSel = await withRetry("gSel", async () => a.client.from("global_stop_list").select("value"));
    expect(gSel.error).not.toBeNull();
  });

  it("стоп-лист: добавить и удалить свою запись, B не видит", async () => {
    const ins = await withRetry("slIns", async () =>
      a.client.from("stop_list").insert({ owner_id: a.id, value: "+996700111222", kind: "phone" }).select("id").single(),
    );
    expect(ins.error).toBeNull();
    const seenByB = await withRetry("slB", async () => b.client.from("stop_list").select("id"));
    expect(seenByB.data).toHaveLength(0);
    const delByB = await withRetry("slDelB", async () =>
      b.client.from("stop_list").delete().eq("id", ins.data!.id).select("id"),
    );
    expect(delByB.data ?? []).toHaveLength(0);
    const del = await withRetry("slDel", async () =>
      a.client.from("stop_list").delete().eq("id", ins.data!.id).select("id"),
    );
    expect(del.error).toBeNull();
    expect(del.data).toHaveLength(1);
    const forged = await withRetry("slF", async () =>
      b.client.from("stop_list").insert({ owner_id: a.id, value: "x@example.com", kind: "email" }),
    );
    expect(forged.error).not.toBeNull();
  });
});
