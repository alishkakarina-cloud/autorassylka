import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isStopMessage, normalizeStopInput, unsubscribeByToken } from "@/lib/stoplist";
import { adminClient, createTestUser, deleteTestUser, withRetry } from "./helpers/supabase";

vi.mock("server-only", () => ({}));
vi.setConfig({ testTimeout: 30000, hookTimeout: 60000 });

const vectors = JSON.parse(readFileSync("test-vectors/stop-words.json", "utf8")) as { stop: string[]; go: string[] };
const workflow = JSON.parse(readFileSync("n8n/workflows/evolution-webhook.json", "utf8"));
const n8nCode: string = workflow.nodes.find((n: { name: string }) => n.name === "Обновить wa_accounts").parameters.jsCode;

function extractFn(src: string): string {
  const m = src.match(/\/\/ <isStopMessage>\n([\s\S]*?)\/\/ <\/isStopMessage>/);
  if (!m) throw new Error("isStopMessage markers not found");
  return m[1];
}

describe("isStopMessage", () => {
  it.each(vectors.stop)("стоп: %j", (t) => expect(isStopMessage(t)).toBe(true));
  it.each(vectors.go)("не стоп: %j", (t) => expect(isStopMessage(t)).toBe(false));
  it("не строка — false", () => {
    expect(isStopMessage(undefined)).toBe(false);
    expect(isStopMessage(null)).toBe(false);
  });
});

describe("копия функции в n8n", () => {
  it("не разошлась с lib/stoplist.ts", () => {
    const lib = extractFn(readFileSync("lib/stoplist.ts", "utf8")).replace("(text: unknown): boolean", "(text)");
    expect(extractFn(n8nCode).trim()).toBe(lib.trim());
  });
  it("даёт те же ответы на общих примерах", () => {
    const fn = new Function(`${extractFn(n8nCode)}\nreturn isStopMessage;`)() as (t: unknown) => boolean;
    for (const t of vectors.stop) expect(fn(t), t).toBe(true);
    for (const t of vectors.go) expect(fn(t), t).toBe(false);
  });
});

describe("Code-узел n8n: messages.upsert", () => {
  type Call = { method: string; url: string; body?: Record<string, unknown> };
  const NAME = `c_${"a".repeat(32)}`;

  async function run(data: unknown, event = "messages.upsert") {
    const calls: Call[] = [];
    const ctx = {
      helpers: {
        httpRequest: async (o: Call & { method: string }) => {
          calls.push({ method: o.method, url: o.url, body: o.body });
          return o.method === "GET" ? [{ owner_id: "owner-1" }] : [];
        },
      },
    };
    const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
    const fn = new AsyncFn("$env", "$input", n8nCode);
    const out = await fn.call(
      ctx,
      { SUPABASE_URL: "http://sb.test", SUPABASE_SERVICE_ROLE_KEY: "k" },
      { first: () => ({ json: { body: { event, instance: NAME, data } } }) },
    );
    return { calls, out: out[0].json };
  }
  const msg = (text: string, o: Record<string, unknown> = {}, jid = "996555123456@s.whatsapp.net") => ({
    key: { remoteJid: jid, fromMe: false, id: "X" },
    message: { conversation: text },
    ...o,
  });

  it("«СТОП!» от клиента: общий и личный стоп-лист, pending → skipped", async () => {
    const { calls, out } = await run(msg("СТОП!"));
    expect(out.stopped).toBe(1);
    const posts = calls.filter((c) => c.method !== "GET");
    expect(posts[0].url).toContain("/global_stop_list");
    expect(posts[0].body).toEqual({ value: "+996555123456", kind: "phone" });
    expect(posts[1].url).toContain("/stop_list");
    expect(posts[1].body).toMatchObject({ owner_id: "owner-1", value: "+996555123456", reason: "Ответил «стоп» в WhatsApp" });
    expect(posts[2].method).toBe("PATCH");
    expect(posts[2].url).toContain("status=eq.pending");
    expect(posts[2].url).toContain("to_address=eq.%2B996555123456");
    expect(posts[2].body).toEqual({ status: "skipped", error: "Получатель отписался" });
  });
  it("extendedTextMessage.text и устройство в jid", async () => {
    const m = { key: { remoteJid: "996555123456:12@s.whatsapp.net", fromMe: false }, message: { extendedTextMessage: { text: "Не пишите больше" } } };
    expect((await run(m)).out.stopped).toBe(1);
  });
  it("игнорирует: свои сообщения, группы, обычный текст, другие события", async () => {
    expect((await run(msg("стоп", { key: { remoteJid: "996555123456@s.whatsapp.net", fromMe: true } }))).calls).toHaveLength(0);
    expect((await run(msg("стоп", {}, "120363000000@g.us"))).calls).toHaveLength(0);
    expect((await run(msg("стоимость?"))).calls).toHaveLength(0);
    expect((await run(msg("стоп"), "send.message")).calls).toHaveLength(0);
  });
});

describe("normalizeStopInput", () => {
  it("телефон → E.164", () => {
    expect(normalizeStopInput("+996 (555) 123-456")).toEqual({ value: "+996555123456", kind: "phone" });
    expect(normalizeStopInput("996555123456")).toEqual({ value: "+996555123456", kind: "phone" });
  });
  it("email → trim + lower-case", () => {
    expect(normalizeStopInput("  Foo@Example.COM ")).toEqual({ value: "foo@example.com", kind: "email" });
  });
  it("мусор → null", () => {
    for (const s of ["", "   ", "abc", "123", "a@b", "@example.com"]) expect(normalizeStopInput(s)).toBeNull();
  });
});

type U = { id: string; client: SupabaseClient };

describe("отписка по токену (живая БД)", () => {
  let a: U;
  let b: U;
  let campaignId: string;
  const phones: string[] = [];
  const emailAddr = `unsub-${randomUUID()}@example.com`;
  const tokens: Record<string, string> = {};
  const admin = adminClient();

  async function addMsg(owner: string, lead: string, channel: "email" | "whatsapp", to: string, status = "pending") {
    const token = randomBytes(32).toString("hex");
    const r = await withRetry("msg", async () =>
      admin
        .from("campaign_messages")
        .insert({ campaign_id: campaignId, owner_id: owner, lead_id: lead, channel, to_address: to, body: "Привет", status, unsubscribe_token: token })
        .select("id")
        .single(),
    );
    if (r.error) throw r.error;
    return { id: r.data.id as string, token };
  }
  const msgStatus = async (id: string) =>
    (await admin.from("campaign_messages").select("status, error").eq("id", id).single()).data;

  const businessIds: string[] = [];
  async function newLead(owner: string): Promise<string> {
    const biz = await withRetry("biz", async () =>
      admin.from("businesses").insert({ name: `Тест-${randomUUID()}`, country: "KG", city: "Бишкек", sources: ["2gis"] }).select("id").single(),
    );
    if (biz.error) throw biz.error;
    businessIds.push(biz.data.id);
    const l = await admin.from("leads").insert({ owner_id: owner, business_id: biz.data.id }).select("id").single();
    if (l.error) throw l.error;
    return l.data.id;
  }

  beforeAll(async () => {
    a = await createTestUser("client");
    b = await createTestUser("client");
    const c = await admin
      .from("campaigns")
      .insert({ owner_id: a.id, name: "Тест", channel: "email", country: "KG", wa_template: "Привет" })
      .select("id")
      .single();
    if (c.error) throw c.error;
    campaignId = c.data.id;
  }, 60000);

  afterAll(async () => {
    const vals = [emailAddr, ...phones];
    await admin.from("global_stop_list").delete().in("value", vals);
    for (const u of [a, b]) if (u) await deleteTestUser(u.id); // каскадом уходят campaigns, messages, stop_list, leads
    if (businessIds.length) await admin.from("businesses").delete().in("id", businessIds);
  });

  it("токен: адрес в обоих списках, pending этому адресу (любого владельца) → skipped, чужие не тронуты", async () => {
    const mine = await addMsg(a.id, await newLead(a.id), "email", emailAddr);
    // тот же адрес у другого клиента в своей кампании
    const camp2 = await admin
      .from("campaigns")
      .insert({ owner_id: b.id, name: "Тест B", channel: "email", country: "KG", wa_template: "Привет" })
      .select("id")
      .single();
    if (camp2.error) throw camp2.error;
    const theirs = await withRetry("m2", async () =>
      admin
        .from("campaign_messages")
        .insert({ campaign_id: camp2.data.id, owner_id: b.id, lead_id: await newLead(b.id), channel: "email", to_address: emailAddr, body: "x", unsubscribe_token: randomBytes(32).toString("hex") })
        .select("id")
        .single(),
    );
    const sent = await addMsg(a.id, await newLead(a.id), "email", `other-${randomUUID()}@example.com`);
    const other = await admin.from("campaign_messages").select("to_address").eq("id", sent.id).single();
    tokens.mine = mine.token;

    expect(await unsubscribeByToken(admin, mine.token)).toBe(true);

    const g = await admin.from("global_stop_list").select("value, kind").eq("value", emailAddr);
    expect(g.data).toEqual([{ value: emailAddr, kind: "email" }]);
    const s = await admin.from("stop_list").select("owner_id, reason, kind").eq("value", emailAddr);
    expect(s.data).toEqual([{ owner_id: a.id, reason: "Отписался по ссылке", kind: "email" }]);
    expect(await msgStatus(mine.id)).toEqual({ status: "skipped", error: "Получатель отписался" });
    expect(await msgStatus(theirs.data!.id)).toEqual({ status: "skipped", error: "Получатель отписался" });
    expect((await msgStatus(sent.id))?.status).toBe("pending");
    await admin.from("global_stop_list").delete().eq("value", other.data!.to_address);
  });

  it("повторная отписка идемпотентна", async () => {
    expect(await unsubscribeByToken(admin, tokens.mine)).toBe(true);
    const g = await admin.from("global_stop_list").select("value").eq("value", emailAddr);
    expect(g.data).toHaveLength(1);
    const s = await admin.from("stop_list").select("id").eq("value", emailAddr);
    expect(s.data).toHaveLength(1);
  });

  it("WhatsApp-сообщение: адрес — телефон, kind phone", async () => {
    const phone = `+99655${Math.floor(1000000 + Math.random() * 8999999)}`;
    phones.push(phone);
    const m = await addMsg(a.id, await newLead(a.id), "whatsapp", phone);
    expect(await unsubscribeByToken(admin, m.token)).toBe(true);
    const g = await admin.from("global_stop_list").select("kind").eq("value", phone);
    expect(g.data).toEqual([{ kind: "phone" }]);
    expect((await msgStatus(m.id))?.status).toBe("skipped");
  });

  it("неизвестный и кривой токен → false, ничего не пишется", async () => {
    expect(await unsubscribeByToken(admin, randomBytes(32).toString("hex"))).toBe(false);
    expect(await unsubscribeByToken(admin, "x")).toBe(false);
    expect(await unsubscribeByToken(admin, "a".repeat(40) + "'; drop")).toBe(false);
  });

  it("route handler: POST one-click → 200, GET-страница, плохой токен → 404", async () => {
    const { POST } = await import("@/app/u/[token]/route");
    const phone = `+99655${Math.floor(1000000 + Math.random() * 8999999)}`;
    phones.push(phone);
    const m = await addMsg(a.id, await newLead(a.id), "whatsapp", phone);
    const ok = await POST(new Request("http://x/u/t", { method: "POST" }), { params: Promise.resolve({ token: m.token }) });
    expect(ok.status).toBe(200);
    expect((await msgStatus(m.id))?.status).toBe("skipped");
    const bad = await POST(new Request("http://x/u/t", { method: "POST" }), { params: Promise.resolve({ token: "nope-nope-nope-nope-nope" }) });
    expect(bad.status).toBe(404);
    const { GET } = await import("@/app/u/[token]/route");
    const page = await GET(new Request("http://x/u/t"), { params: Promise.resolve({ token: m.token }) });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Вы отписались от рассылки. Больше писем не будет.");
    const badPage = await GET(new Request("http://x/u/t"), { params: Promise.resolve({ token: "nope-nope-nope-nope-nope" }) });
    expect(await badPage.text()).toContain("Ссылка недействительна");
  });

  it("клиент B не видит стоп-лист клиента A; общий список клиенту недоступен", async () => {
    const own = await b.client.from("stop_list").select("value").eq("value", emailAddr);
    expect(own.error).toBeNull();
    expect(own.data).toHaveLength(0);
    const seenByA = await a.client.from("stop_list").select("value").eq("value", emailAddr);
    expect(seenByA.data).toHaveLength(1);
    const glob = await a.client.from("global_stop_list").select("value");
    expect(glob.error !== null || (glob.data ?? []).length === 0).toBe(true);
    // клиент удаляет свою запись — общий список остаётся
    const del = await a.client.from("stop_list").delete().eq("value", emailAddr).select("id");
    expect(del.data).toHaveLength(1);
    const g = await admin.from("global_stop_list").select("value").eq("value", emailAddr);
    expect(g.data).toHaveLength(1);
    // чужую запись удалить нельзя
    const foreign = await b.client.from("stop_list").insert({ owner_id: a.id, value: "x@example.com", kind: "email" });
    expect(foreign.error).not.toBeNull();
  });
});
