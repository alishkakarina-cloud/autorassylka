"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAccess } from "@/lib/access";
import { createAdminClient } from "@/lib/supabase/admin";
import { createServerClient } from "@/lib/supabase/server";

export type WaActionResult = { ok: true; id: string } | { ok: false; error: string };

const labelSchema = z.string().trim().max(60);
const idSchema = z.string().uuid();
const NOT_FOUND = "Номер не найден";

export async function requestWaConnect(label: string): Promise<WaActionResult> {
  const me = await requireAccess();
  const parsed = labelSchema.safeParse(label ?? "");
  if (!parsed.success) return { ok: false, error: "Название — не длиннее 60 символов" };

  const supabase = await createServerClient();
  // RLS сама проверяет доступ и лимит номеров; клиентский ключ — чтобы не обойти её
  const { data, error } = await supabase
    .from("wa_accounts")
    .insert({ owner_id: me.id, label: parsed.data || null })
    .select("id")
    .single();
  if (error || !data) {
    const { data: left } = await supabase.rpc("wa_slots_left");
    return {
      ok: false,
      error: (left ?? 0) <= 0 ? "Лимит номеров по тарифу исчерпан" : "Не удалось начать подключение",
    };
  }
  revalidatePath("/app/channels");
  return { ok: true, id: data.id };
}

/** Своя строка (через RLS), иначе null. */
async function findOwn(id: string) {
  const supabase = await createServerClient();
  const { data } = await supabase
    .from("wa_accounts")
    .select("id, owner_id, status, delete_requested")
    .eq("id", id)
    .maybeSingle();
  return { supabase, row: data };
}

export async function retryWaConnect(id: string): Promise<WaActionResult> {
  const me = await requireAccess();
  if (!idSchema.safeParse(id).success) return { ok: false, error: NOT_FOUND };
  const { supabase, row } = await findOwn(id);
  if (!row || row.owner_id !== me.id || row.delete_requested) return { ok: false, error: NOT_FOUND };
  const stuck = row.status === "pending" || row.status === "qr"; // сервер не отвечает / QR протух
  if (!["failed", "disconnected"].includes(row.status) && !stuck) {
    return { ok: false, error: "Попробовать снова можно только для отключённого номера или после ошибки" };
  }
  if (row.status === "failed") {
    // строка с ошибкой слот не занимает — после повтора займёт
    const { data: left } = await supabase.rpc("wa_slots_left");
    if ((left ?? 0) <= 0) return { ok: false, error: "Лимит номеров по тарифу исчерпан" };
  }

  const { data, error } = await createAdminClient()
    .from("wa_accounts")
    .update({
      status: "pending",
      qr_base64: null,
      qr_updated_at: null,
      last_error: null,
      connect_started_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("owner_id", me.id)
    .eq("status", row.status)
    .select("id");
  if (error?.code === "42501") return { ok: false, error: "Лимит номеров по тарифу исчерпан" };
  if (error || !data?.length) return { ok: false, error: "Не удалось повторить подключение" };
  revalidatePath("/app/channels");
  return { ok: true, id };
}

export async function removeWaAccount(id: string): Promise<WaActionResult> {
  const me = await requireAccess();
  if (!idSchema.safeParse(id).success) return { ok: false, error: NOT_FOUND };
  const { row } = await findOwn(id);
  if (!row || row.owner_id !== me.id) return { ok: false, error: NOT_FOUND };
  if (row.delete_requested) return { ok: true, id }; // уже удаляется

  const { data, error } = await createAdminClient()
    .from("wa_accounts")
    .update({ status: "disconnected", delete_requested: true, qr_base64: null })
    .eq("id", id)
    .eq("owner_id", me.id)
    .eq("delete_requested", false)
    .select("id");
  if (error || !data?.length) return { ok: false, error: "Не удалось удалить номер" };
  revalidatePath("/app/channels");
  return { ok: true, id };
}
