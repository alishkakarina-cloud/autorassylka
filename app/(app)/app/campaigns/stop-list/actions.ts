"use server";

import { revalidatePath } from "next/cache";
import { requireAccess } from "@/lib/access";
import { normalizeStopInput } from "@/lib/stoplist";
import { createServerClient } from "@/lib/supabase/server";

export type StopResult = { ok: true } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function addStopEntry(raw: string, country: string): Promise<StopResult> {
  const me = await requireAccess();
  const n = normalizeStopInput(typeof raw === "string" ? raw : "", typeof country === "string" ? country : "KG");
  if (!n) return { ok: false, error: "Введите телефон в международном формате или email" };
  const supabase = await createServerClient();
  const { error } = await supabase
    .from("stop_list")
    .insert({ owner_id: me.id, value: n.value, kind: n.kind, reason: "Добавлено вручную" });
  if (error) {
    if (error.code === "23505") return { ok: false, error: "Этот адрес уже в стоп-листе" };
    console.error("addStopEntry failed", error.code, error.message);
    return { ok: false, error: "Не удалось добавить. Попробуйте ещё раз" };
  }
  revalidatePath("/app/campaigns/stop-list");
  return { ok: true };
}

export async function removeStopEntry(id: string): Promise<StopResult> {
  const me = await requireAccess();
  if (typeof id !== "string" || !UUID.test(id)) return { ok: false, error: "Запись не найдена" };
  const supabase = await createServerClient();
  const { data, error } = await supabase.from("stop_list").delete().eq("id", id).eq("owner_id", me.id).select("id");
  if (error) {
    console.error("removeStopEntry failed", error.code, error.message);
    return { ok: false, error: "Не удалось удалить. Попробуйте ещё раз" };
  }
  if (!data?.length) return { ok: false, error: "Запись не найдена" };
  revalidatePath("/app/campaigns/stop-list");
  return { ok: true };
}
