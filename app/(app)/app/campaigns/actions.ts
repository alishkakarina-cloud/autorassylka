"use server";

import { revalidatePath } from "next/cache";
import { requireAccess } from "@/lib/access";
import { createAdminClient } from "@/lib/supabase/admin";
import { createServerClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";
import {
  applyRecipientFilters,
  candidateValues,
  normalizeEmail,
  normalizePhone,
  rowToInput,
  tallyRecipients,
  type RecipientLead,
} from "@/lib/campaign";
import { previewVariants, validateTemplate } from "@/lib/template";
import { campaignSchema, recipientsSchema, type CampaignInput, type RecipientsInput } from "@/lib/validation/campaign";
import { idSchema } from "@/lib/validation/search";

export type ActionResult = { ok: true; id: string } | { ok: false; error: string };
export type CountResult = { ok: true; wa: number; email: number; stopped: number } | { ok: false; error: string };
export type PreviewResult =
  | { ok: true; variants: string[]; sample: { название: string; город: string; категория: string }; isExample: boolean }
  | { ok: false; error: string };

const NOT_FOUND = "Рассылка не найдена";
const LOAD_FAILED = "Не удалось загрузить рассылку. Попробуйте ещё раз";
const LEADS_LOAD_FAILED = "Не удалось загрузить клиентов. Попробуйте ещё раз";
const PAGE = 1000;
const MAX_LEADS = 20000;
const IN_CHUNK = 300;
const SAMPLE = { название: "Кофейня Пример", город: "Бишкек", категория: "кофейня" };

type Supabase = Awaited<ReturnType<typeof createServerClient>>;

function firstIssue(e: { issues: { message: string }[] }): string {
  return e.issues[0]?.message ?? "Проверьте поля формы";
}

/** Все поиски должны принадлежать пользователю (проверка клиентским ключом — RLS + owner_id). */
async function searchesAreOwn(supabase: Supabase, ownerId: string, ids: string[]): Promise<boolean | "error"> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return true;
  const { data, error } = await supabase.from("searches").select("id").eq("owner_id", ownerId).in("id", unique);
  if (error) {
    console.error("campaigns searchesAreOwn failed", error.code, error.message);
    return "error";
  }
  return (data?.length ?? 0) === unique.length;
}

function toRow(input: CampaignInput) {
  return {
    name: input.name,
    channel: input.channel,
    both_mode: input.both_mode,
    search_ids: input.search_ids,
    lead_filters: input.lead_filters as Json,
    wa_template: input.wa_template ?? null,
    email_subject: input.email_subject ?? null,
    email_template: input.email_template ?? null,
    country: input.country,
    days: input.days,
    hour_from: input.hour_from,
    hour_to: input.hour_to,
    wa_delay_min: input.wa_delay_min,
    wa_delay_max: input.wa_delay_max,
    email_delay_min: input.email_delay_min,
    email_delay_max: input.email_delay_max,
    start_at: input.start_at,
  };
}

export async function saveCampaign(input: unknown, id?: string): Promise<ActionResult> {
  const me = await requireAccess();
  if (id !== undefined && !idSchema.safeParse(id).success) return { ok: false, error: NOT_FOUND };
  const parsed = campaignSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  const supabase = await createServerClient();
  const own = await searchesAreOwn(supabase, me.id, parsed.data.search_ids);
  if (own === "error") return { ok: false, error: "Не удалось проверить выбранные списки. Попробуйте ещё раз" };
  if (!own) return { ok: false, error: "Один из выбранных списков не найден" };
  const row = toRow(parsed.data);

  if (id) {
    const { data, error } = await supabase
      .from("campaigns")
      .update(row)
      .eq("id", id)
      .eq("owner_id", me.id)
      .eq("status", "draft")
      .select("id");
    if (error) {
      console.error("saveCampaign update failed", error.code, error.message);
      return { ok: false, error: "Не удалось сохранить рассылку. Попробуйте ещё раз" };
    }
    if (!data?.length) return { ok: false, error: "Рассылка не найдена или уже запущена — править можно только черновик" };
    revalidatePath("/app/campaigns");
    return { ok: true, id };
  }

  const { data, error } = await supabase
    .from("campaigns")
    .insert({ ...row, owner_id: me.id })
    .select("id")
    .single();
  if (error || !data) {
    console.error("saveCampaign insert failed", error?.code, error?.message);
    return { ok: false, error: "Не удалось сохранить рассылку. Попробуйте ещё раз" };
  }
  revalidatePath("/app/campaigns");
  return { ok: true, id: data.id };
}

// ===== Лиды и подсчёт получателей =====

async function pageAll<T>(fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>) {
  const out: T[] = [];
  for (let from = 0; from < MAX_LEADS + PAGE; from += PAGE) {
    const { data, error } = await fetchPage(from, from + PAGE - 1);
    if (error) return null;
    out.push(...(data ?? []));
    if ((data?.length ?? 0) < PAGE) return out;
  }
  return out;
}

type LoadedLeads = { ok: true; leads: RecipientLead[] } | { ok: false; error: string };

async function loadLeads(supabase: Supabase, ownerId: string, r: RecipientsInput): Promise<LoadedLeads> {
  const rows = await pageAll<RecipientLead>((from, to) =>
    applyRecipientFilters(
      supabase.from("my_leads").select("lead_id, phone, phone_is_mobile, email").eq("owner_id", ownerId),
      r.search_ids,
      r.lead_filters as Record<string, unknown>,
    )
      .order("lead_id")
      .range(from, to),
  );
  if (!rows) return { ok: false, error: LEADS_LOAD_FAILED };
  if (rows.length > MAX_LEADS) return { ok: false, error: "Слишком много клиентов — выберите меньше списков" };
  let leads = rows;
  if ((r.lead_filters as { notContacted?: boolean }).notContacted) {
    // Уже написали или стоит в очереди другой кампании — по лиду и по самому номеру/почте.
    const sent = await pageAll<{ lead_id: string; to_address: string }>((from, to) =>
      supabase
        .from("campaign_messages")
        .select("lead_id, to_address")
        .eq("owner_id", ownerId)
        .in("status", ["sent", "sending", "pending"])
        .order("id")
        .range(from, to),
    );
    if (!sent) return { ok: false, error: LEADS_LOAD_FAILED };
    const done = new Set(sent.map((s) => s.lead_id));
    const addrs = new Set(sent.map((s) => s.to_address));
    const phone = (p: string | null) => (p ? "+" + p.replace(/\D/g, "") : null);
    leads = rows.filter(
      (l) =>
        !(l.lead_id && done.has(l.lead_id)) &&
        !(phone(l.phone) && addrs.has(phone(l.phone)!)) &&
        !(l.email && addrs.has(l.email.trim().toLowerCase())),
    );
  }
  return { ok: true, leads };
}

async function ownStopValues(supabase: Supabase, ownerId: string): Promise<Set<string> | null> {
  const rows = await pageAll<{ value: string }>((from, to) =>
    supabase.from("stop_list").select("value").eq("owner_id", ownerId).order("id").range(from, to),
  );
  if (!rows) return null;
  const set = new Set<string>();
  for (const { value } of rows) {
    const v = value.includes("@") ? normalizeEmail(value) : normalizePhone(value);
    if (v) set.add(v);
  }
  return set;
}

/** Общий стоп-лист: через серверный ключ, наружу уходят только значения для проверки, не подробности. */
async function globalStopValues(values: string[]): Promise<Set<string> | null> {
  const admin = createAdminClient();
  const found = new Set<string>();
  for (let i = 0; i < values.length; i += IN_CHUNK) {
    const { data, error } = await admin
      .from("global_stop_list")
      .select("value")
      .in("value", values.slice(i, i + IN_CHUNK));
    if (error) {
      console.error("global_stop_list lookup failed", error.code, error.message);
      return null;
    }
    for (const { value } of data ?? []) found.add(value);
  }
  return found;
}

async function countFor(me: { id: string }, r: RecipientsInput): Promise<CountResult> {
  const supabase = await createServerClient();
  const loaded = await loadLeads(supabase, me.id, r);
  if (!loaded.ok) return loaded;
  const own = await ownStopValues(supabase, me.id);
  if (!own) return { ok: false, error: LEADS_LOAD_FAILED };
  const global = await globalStopValues(candidateValues(loaded.leads, r.channel, r.both_mode));
  if (!global) return { ok: false, error: LEADS_LOAD_FAILED };
  const t = tallyRecipients(loaded.leads, (v) => own.has(v) || global.has(v), r.channel, r.both_mode);
  return { ok: true, ...t };
}

export async function countRecipients(input: unknown): Promise<CountResult> {
  const me = await requireAccess();
  const parsed = recipientsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  return countFor(me, parsed.data);
}

/** «Показать 3 варианта»: на примере первого подходящего лида (или условного, если лидов нет). */
export async function previewTemplate(input: unknown): Promise<PreviewResult> {
  const me = await requireAccess();
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const parsed = recipientsSchema.pick({ search_ids: true, lead_filters: true }).safeParse(o);
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  const text = typeof o.text === "string" ? o.text : "";
  if (!text.trim()) return { ok: false, error: "Сначала напишите текст" };
  if (text.length > 2000) return { ok: false, error: "Текст — не длиннее 2000 символов" };

  const supabase = await createServerClient();
  const { data, error } = await applyRecipientFilters(
    supabase.from("my_leads").select("name, city, category").eq("owner_id", me.id),
    parsed.data.search_ids,
    parsed.data.lead_filters as Record<string, unknown>,
  )
    .not("name", "is", null)
    .order("lead_id")
    .limit(1);
  if (error) {
    console.error("previewTemplate lead failed", error.code, error.message);
    return { ok: false, error: LEADS_LOAD_FAILED };
  }
  const lead = data?.[0];
  const sample = lead
    ? { название: lead.name ?? SAMPLE.название, город: lead.city ?? "", категория: lead.category ?? "" }
    : SAMPLE;
  try {
    return { ok: true, variants: previewVariants(text, sample, 3), sample, isExample: !lead };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Не удалось показать варианты" };
  }
}

// ===== Запуск, пауза, возобновление, отмена =====

async function findOwn(supabase: Supabase, id: string, ownerId: string) {
  const { data, error } = await supabase.from("campaigns").select("*").eq("id", id).maybeSingle();
  if (error) {
    console.error("campaigns findOwn failed", error.code, error.message);
    return "error" as const;
  }
  return data && data.owner_id === ownerId ? data : null;
}

export async function launchCampaign(id: string): Promise<ActionResult> {
  const me = await requireAccess();
  if (!idSchema.safeParse(id).success) return { ok: false, error: NOT_FOUND };
  const supabase = await createServerClient();
  const row = await findOwn(supabase, id, me.id);
  if (row === "error") return { ok: false, error: LOAD_FAILED };
  if (!row) return { ok: false, error: NOT_FOUND };
  if (row.status !== "draft") return { ok: false, error: "Эта рассылка уже запущена" };

  const parsed = campaignSchema.safeParse(rowToInput(row));
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
  const c = parsed.data;
  const own = await searchesAreOwn(supabase, me.id, c.search_ids);
  if (own === "error") return { ok: false, error: "Не удалось проверить выбранные списки. Попробуйте ещё раз" };
  if (!own) return { ok: false, error: "Один из выбранных списков не найден" };

  if (c.channel === "whatsapp" || c.channel === "both") {
    const { data, error } = await supabase
      .from("wa_accounts")
      .select("id")
      .eq("owner_id", me.id)
      .eq("status", "connected")
      .limit(1);
    if (error) return { ok: false, error: LOAD_FAILED };
    if (!data?.length) return { ok: false, error: "Подключите номер WhatsApp" };
  }
  if (c.channel === "email" || c.channel === "both") {
    const { data, error } = await supabase
      .from("email_accounts")
      .select("id")
      .eq("owner_id", me.id)
      .eq("status", "ok")
      .limit(1);
    if (error) return { ok: false, error: LOAD_FAILED };
    if (!data?.length) return { ok: false, error: "Подключите и проверьте почту" };
  }

  const counted = await countFor(me, { channel: c.channel, both_mode: c.both_mode, search_ids: c.search_ids, lead_filters: c.lead_filters });
  if (!counted.ok) return counted;
  if (counted.wa + counted.email === 0) {
    return { ok: false, error: "Нет получателей по выбранным условиям. Выберите другие списки или найдите новых клиентов" };
  }

  // сначала переключаем статус (условно), воркер разворачивает сообщения уже из замороженной строки
  const admin = createAdminClient();
  const { data: flipped, error } = await admin
    .from("campaigns")
    .update({ status: "scheduled" })
    .eq("id", id)
    .eq("owner_id", me.id)
    .eq("status", "draft")
    .select("id");
  if (error) {
    console.error("launchCampaign flip failed", error.code, error.message);
    return { ok: false, error: "Не удалось запустить рассылку. Попробуйте ещё раз" };
  }
  if (!flipped?.length) return { ok: false, error: "Эта рассылка уже запущена" };
  revalidatePath("/app/campaigns");
  return { ok: true, id };
}

async function transition(
  id: string,
  from: string[],
  to: string,
  failText: string,
  extra: Record<string, unknown> = {},
): Promise<ActionResult> {
  const me = await requireAccess();
  if (!idSchema.safeParse(id).success) return { ok: false, error: NOT_FOUND };
  const supabase = await createServerClient();
  const row = await findOwn(supabase, id, me.id);
  if (row === "error") return { ok: false, error: LOAD_FAILED };
  if (!row) return { ok: false, error: NOT_FOUND };
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("campaigns")
    .update({ status: to, ...extra })
    .eq("id", id)
    .eq("owner_id", me.id)
    .in("status", from)
    .select("id");
  if (error) {
    console.error("campaign transition failed", to, error.code, error.message);
    return { ok: false, error: "Не удалось выполнить действие. Попробуйте ещё раз" };
  }
  if (!data?.length) return { ok: false, error: failText };
  if (to === "cancelled") {
    const { error: e2 } = await admin
      .from("campaign_messages")
      .update({ status: "skipped", error: "Рассылка остановлена" })
      .eq("campaign_id", id)
      .eq("owner_id", me.id)
      .eq("status", "pending");
    if (e2) console.error("cancel skip messages failed", e2.code, e2.message);
  }
  revalidatePath("/app/campaigns");
  revalidatePath(`/app/campaigns/${id}`);
  return { ok: true, id };
}

export async function pauseCampaign(id: string): Promise<ActionResult> {
  return transition(id, ["running"], "paused", "Поставить на паузу можно только идущую рассылку");
}

export async function resumeCampaign(id: string): Promise<ActionResult> {
  // Кампания, которую ещё не успели материализовать (пауза из-за ошибки шаблона и т.п.),
  // возвращается в «Запланирована» — воркер подготовит сообщения сам.
  const me = await requireAccess();
  if (!idSchema.safeParse(id).success) return { ok: false, error: NOT_FOUND };
  const row = await findOwn(await createServerClient(), id, me.id);
  if (row === "error") return { ok: false, error: LOAD_FAILED };
  if (!row) return { ok: false, error: NOT_FOUND };
  const to = row.materialized_at ? "running" : "scheduled";
  return transition(id, ["paused"], to, "Продолжить можно только рассылку на паузе", to === "scheduled" ? { note: null } : {});
}

export async function cancelCampaign(id: string): Promise<ActionResult> {
  return transition(
    id,
    ["scheduled", "running", "paused"],
    "cancelled",
    "Отменить можно только запланированную, идущую или приостановленную рассылку",
    { finished_at: new Date().toISOString() },
  );
}

export type DraftResult = { ok: true; text: string } | { ok: false; error: string };

/** ИИ пишет текст первого сообщения под предложение клиента (из поиска). */
export async function draftCampaignText(searchIds: string[]): Promise<DraftResult> {
  const me = await requireAccess();
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return { ok: false, error: "ИИ-помощник пока не подключён" };
  const ids = (Array.isArray(searchIds) ? searchIds : []).filter((x) => idSchema.safeParse(x).success).slice(0, 20);
  const supabase = await createServerClient();
  let q = supabase.from("searches").select("niche, city, offer").eq("owner_id", me.id).not("offer", "is", null);
  if (ids.length > 0) q = q.in("id", ids);
  const { data } = await q.order("created_at", { ascending: false }).limit(1);
  const s = data?.[0];
  if (!s?.offer?.trim()) return { ok: false, error: "Укажите предложение в поиске: ИИ пишет текст под него" };

  const prompt = `Ты пишешь первое сообщение в WhatsApp для холодной рассылки на русском.
Кому: компании из ниши «${s.niche}», город ${s.city}.
Что предлагает отправитель: «${s.offer}».

Требования:
- 3–5 коротких предложений, без воды, без эмодзи, без капса, без слов «уникальный», «лучший».
- Тон живой и уважительный, как пишет человек, не робот.
- Начни с «{Здравствуйте|Добрый день}, {название}!» или так же.
- Сразу после приветствия вставь {зацепка} в отдельной строке (это персональная фраза про компанию, её подставит система).
- В конце один простой вопрос-призыв, например показать пример за 5 минут.
- Допустимы только переменные {название}, {город}, {зацепка} и варианты слов в виде {вариант 1|вариант 2}. Других фигурных скобок и квадратных скобок не используй.
Верни только текст сообщения, без пояснений и кавычек.`;

  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: "claude-haiku-5-5", max_tokens: 1500, messages: [{ role: "user", content: prompt }] }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!r.ok) return { ok: false, error: "ИИ сейчас недоступен. Попробуйте ещё раз" };
    const j = (await r.json()) as { content?: { type: string; text?: string }[] };
    const text = (j.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("").trim();
    if (!text || text.length > 1500) return { ok: false, error: "ИИ вернул странный текст. Попробуйте ещё раз" };
    if (!validateTemplate(text).ok) return { ok: false, error: "ИИ ошибся в оформлении текста. Попробуйте ещё раз" };
    return { ok: true, text };
  } catch {
    return { ok: false, error: "ИИ сейчас недоступен. Попробуйте ещё раз" };
  }
}
