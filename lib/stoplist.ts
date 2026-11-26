import type { SupabaseClient } from "@supabase/supabase-js";
import { parsePhoneNumberFromString } from "libphonenumber-js";

// ВАЖНО: функция ниже скопирована в Code-узел n8n (n8n/workflows/evolution-webhook.json).
// Тест tests/stoplist.test.ts достаёт её оттуда и гоняет по тем же примерам (test-vectors/stop-words.json).
// <isStopMessage>
const STOP_PHRASES = ["стоп", "stop", "отписаться", "отпишите", "не пишите", "unsubscribe", "хватит", "удалите мой номер"];
function isStopMessage(text: unknown): boolean {
  const t = String(text == null ? "" : text)
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return false;
  return STOP_PHRASES.some((p) => t === p || t.startsWith(p + " "));
}
// </isStopMessage>
export { isStopMessage };

export const UNSUB_SKIP_ERROR = "Получатель отписался";
export const REASON_LINK = "Отписался по ссылке";
export const REASON_WA = "Ответил «стоп» в WhatsApp";

export type StopValue = { value: string; kind: "phone" | "email" };

/** Ввод вручную: email → trim + lower-case, телефон → E.164. null — не похоже ни на то ни на другое. */
export function normalizeStopInput(raw: string): StopValue | null {
  const s = raw.trim();
  if (!s || s.length > 254) return null;
  if (s.includes("@")) {
    const v = s.toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? { value: v, kind: "email" } : null;
  }
  const p = parsePhoneNumberFromString(s.startsWith("+") ? s : `+${s.replace(/\D/g, "")}`);
  if (!p || !p.isValid()) return null;
  return { value: p.number, kind: "phone" };
}

export const TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;

/** Адрес получателя отписался: общий + личный стоп-лист владельца, ожидающие сообщения → skipped. Идемпотентно. */
export async function applyUnsubscribe(
  admin: SupabaseClient,
  p: { value: string; kind: "phone" | "email"; ownerId: string | null; reason: string },
): Promise<boolean> {
  const g = await admin.from("global_stop_list").upsert({ value: p.value, kind: p.kind }, { onConflict: "value" });
  if (g.error) throw new Error(`global_stop_list: ${g.error.message}`);
  if (p.ownerId) {
    const o = await admin
      .from("stop_list")
      .upsert(
        { owner_id: p.ownerId, value: p.value, kind: p.kind, reason: p.reason },
        { onConflict: "owner_id,value", ignoreDuplicates: true },
      );
    if (o.error) throw new Error(`stop_list: ${o.error.message}`);
  }
  const m = await admin
    .from("campaign_messages")
    .update({ status: "skipped", error: UNSUB_SKIP_ERROR })
    .eq("to_address", p.value)
    .eq("status", "pending");
  if (m.error) throw new Error(`campaign_messages: ${m.error.message}`);
  return true;
}

/** Отписка по токену из письма. false — токен неизвестен. Исключение — сбой БД. */
export async function unsubscribeByToken(admin: SupabaseClient, token: string): Promise<boolean> {
  if (!TOKEN_RE.test(token)) return false;
  const { data, error } = await admin
    .from("campaign_messages")
    .select("to_address, owner_id, channel")
    .eq("unsubscribe_token", token)
    .maybeSingle();
  if (error) throw new Error(`unsubscribe lookup: ${error.message}`);
  if (!data) return false;
  const kind = data.channel === "email" ? "email" : "phone";
  await applyUnsubscribe(admin, { value: data.to_address, kind, ownerId: data.owner_id, reason: REASON_LINK });
  return true;
}
