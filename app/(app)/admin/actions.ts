"use server";

import { randomInt } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireAccess } from "@/lib/access";
import { createAdminClient } from "@/lib/supabase/admin";
import { clientIdSchema, clientSchema } from "@/lib/validation/client";

export type ActionResult = { ok: true } | { ok: false; error: string };
export type CreateResult = { ok: true; tempPassword: string } | { ok: false; error: string };

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

function makeTempPassword(): string {
  let s = "";
  for (let i = 0; i < 12; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return s;
}

/** Дата без времени — доступ действует до конца этого дня (UTC). */
function normalizeUntil(v: string | null): string | null {
  if (!v) return null;
  return `${v}T23:59:59Z`;
}

const BAD_ID = "Неверный клиент";
const FIRST_ISSUE = "Проверьте поля формы";

export async function createClient(input: unknown): Promise<CreateResult> {
  await requireAccess({ admin: true });
  const parsed = clientSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: FIRST_ISSUE };
  const { email, access_until, ...rest } = parsed.data;

  const admin = createAdminClient();
  const tempPassword = makeTempPassword();
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: tempPassword,
    email_confirm: true,
  });
  if (error || !data.user) {
    const exists = error?.code === "email_exists" || /already|registered|exists/i.test(error?.message ?? "");
    return { ok: false, error: exists ? "Клиент с таким email уже есть" : "Не удалось создать клиента" };
  }

  const { data: updated, error: upErr } = await admin
    .from("profiles")
    .update({ ...rest, access_until: normalizeUntil(access_until), is_blocked: false })
    .eq("id", data.user.id)
    .select("id");
  if (upErr || !updated?.length) {
    // не оставляем половину клиента без тарифа
    const { error: delErr } = await admin.auth.admin.deleteUser(data.user.id);
    if (delErr) console.error("createClient: не удалось откатить пользователя", data.user.id, delErr.message);
    return { ok: false, error: "Не удалось сохранить тариф, клиент не создан" };
  }

  revalidatePath("/admin");
  return { ok: true, tempPassword };
}

export async function updateClient(id: string, input: unknown): Promise<ActionResult> {
  await requireAccess({ admin: true });
  if (!clientIdSchema.safeParse(id).success) return { ok: false, error: BAD_ID };
  const parsed = clientSchema.omit({ email: true }).safeParse(input);
  if (!parsed.success) return { ok: false, error: FIRST_ISSUE };
  const { access_until, ...rest } = parsed.data;

  const { data, error } = await createAdminClient()
    .from("profiles")
    .update({ ...rest, access_until: normalizeUntil(access_until) })
    .eq("id", id)
    .eq("role", "client")
    .select("id");
  if (error || !data?.length) return { ok: false, error: "Не удалось сохранить" };

  revalidatePath("/admin");
  revalidatePath(`/admin/clients/${id}`);
  return { ok: true };
}

export async function setBlocked(id: string, blocked: boolean): Promise<ActionResult> {
  const me = await requireAccess({ admin: true });
  if (!clientIdSchema.safeParse(id).success) return { ok: false, error: BAD_ID };
  if (id === me.id) return { ok: false, error: "Нельзя заблокировать самого себя" };

  const { data, error } = await createAdminClient()
    .from("profiles")
    .update({ is_blocked: blocked })
    .eq("id", id)
    .eq("role", "client")
    .select("id");
  if (error || !data?.length) return { ok: false, error: "Не удалось изменить статус" };

  revalidatePath("/admin");
  revalidatePath(`/admin/clients/${id}`);
  return { ok: true };
}

export async function setWaDailyLimit(id: string, limit: number): Promise<ActionResult> {
  await requireAccess({ admin: true });
  if (!clientIdSchema.safeParse(id).success) return { ok: false, error: "Неверный номер" };
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    return { ok: false, error: "Лимит должен быть от 1 до 200" };
  }
  const admin = createAdminClient();
  const { data: acc, error: accErr } = await admin.from("wa_accounts").select("id, owner_id").eq("id", id).maybeSingle();
  if (accErr || !acc) return { ok: false, error: "Номер не найден" };
  // только номера клиентов, не админов
  const { data: owner } = await admin.from("profiles").select("id").eq("id", acc.owner_id).eq("role", "client").maybeSingle();
  if (!owner) return { ok: false, error: "Номер не найден" };

  const { data, error } = await admin.from("wa_accounts").update({ daily_limit: limit }).eq("id", id).select("id");
  if (error || !data?.length) return { ok: false, error: "Не удалось сохранить" };

  revalidatePath(`/admin/clients/${acc.owner_id}`);
  return { ok: true };
}
