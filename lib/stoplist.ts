import type { SupabaseClient } from "@supabase/supabase-js";
import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js";

// ВАЖНО: функция ниже скопирована в воркер (scraper/src/inbox/stop-words.ts), стоп-слова из WhatsApp разбирает он.
// Тест scraper/test/inbound-wa.test.ts проверяет, что копия побайтово совпадает, и гоняет примеры (test-vectors/stop-words.json).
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

export const STOP_COUNTRIES = ["KG", "KZ", "RU", "UZ", "AE", "TR", "US", "DE"] as const;
export type StopCountry = (typeof STOP_COUNTRIES)[number];

/** Та же нормализация, что stop_value_norm в БД: email → trim + нижний регистр, телефон → +цифры. */
export function normalizeAddress(v: string): string {
  const t = v.trim();
  return t.includes("@") ? t.toLowerCase() : `+${t.replace(/\D/g, "")}`;
}

/** Ввод вручную: email → trim + lower-case, телефон → E.164 (страна по умолчанию — для местных форматов вроде 0555 123 456). */
export function normalizeStopInput(raw: string, country: string = "KG"): StopValue | null {
  const s = raw.trim();
  if (!s || s.length > 254) return null;
  if (s.includes("@")) {
    const v = s.toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? { value: v, kind: "email" } : null;
  }
  const c = (STOP_COUNTRIES as readonly string[]).includes(country) ? (country as CountryCode) : "KG";
  let p = parsePhoneNumberFromString(s, c);
  if (!p?.isValid() && !s.startsWith("+")) p = parsePhoneNumberFromString(`+${s.replace(/\D/g, "")}`);
  if (!p || !p.isValid()) return null;
  return { value: p.number, kind: "phone" };
}

export const TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;

/** Адрес получателя отписался: общий + личный стоп-лист владельца, ожидающие сообщения → skipped. Идемпотентно. */
export async function applyUnsubscribe(
  admin: SupabaseClient,
  p: { value: string; kind: "phone" | "email"; ownerId: string | null; reason: string },
): Promise<boolean> {
  const value = normalizeAddress(p.value);
  const g = await admin.from("global_stop_list").upsert({ value, kind: p.kind }, { onConflict: "value" });
  if (g.error) throw new Error(`global_stop_list: ${g.error.message}`);
  if (p.ownerId) {
    const o = await admin
      .from("stop_list")
      .upsert(
        { owner_id: p.ownerId, value, kind: p.kind, reason: p.reason },
        { onConflict: "owner_id,value", ignoreDuplicates: true },
      );
    if (o.error) throw new Error(`stop_list: ${o.error.message}`);
  }
  const m = await admin
    .from("campaign_messages")
    .update({ status: "skipped", error: UNSUB_SKIP_ERROR })
    .eq("to_address", value)
    .eq("status", "pending");
  if (m.error) throw new Error(`campaign_messages: ${m.error.message}`);
  return true;
}

type TokenRow = { to_address: string; owner_id: string; channel: string };

/** Найти сообщение по токену, ничего не меняя. null — токен неизвестен. */
export async function findByToken(admin: SupabaseClient, token: string): Promise<TokenRow | null> {
  if (!TOKEN_RE.test(token)) return null;
  const { data, error } = await admin
    .from("campaign_messages")
    .select("to_address, owner_id, channel")
    .eq("unsubscribe_token", token)
    .maybeSingle();
  if (error) throw new Error(`unsubscribe lookup: ${error.message}`);
  return data;
}

/** Отписка по токену из письма. false — токен неизвестен. Исключение — сбой БД. */
export async function unsubscribeByToken(admin: SupabaseClient, token: string): Promise<boolean> {
  const data = await findByToken(admin, token);
  if (!data) return false;
  const kind = data.channel === "email" ? "email" : "phone";
  await applyUnsubscribe(admin, { value: data.to_address, kind, ownerId: data.owner_id, reason: REASON_LINK });
  return true;
}
