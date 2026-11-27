"use server";

import { revalidatePath } from "next/cache";
import { requireAccess } from "@/lib/access";
import { createAdminClient } from "@/lib/supabase/admin";
import { createServerClient } from "@/lib/supabase/server";
import { encryptSecret } from "@/lib/secret";
import { emailAccountSchema, type EmailAccountInput } from "@/lib/validation/email-account";
import { idSchema } from "@/lib/validation/search";

export type EmailActionResult = { ok: true; id: string } | { ok: false; error: string };

const NOT_FOUND = "Ящик не найден";

export async function addEmailAccount(input: EmailAccountInput): Promise<EmailActionResult> {
  const me = await requireAccess();
  const parsed = emailAccountSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Проверьте поля формы" };
  const key = process.env.EMAIL_SECRET_KEY;
  if (!key) return { ok: false, error: "Почта временно недоступна" };

  const v = parsed.data;
  const supabase = await createServerClient();
  // RLS и триггер проверяют доступ и лимит ящиков; клиентский ключ — чтобы не обойти их
  const { data, error } = await supabase
    .from("email_accounts")
    .insert({
      owner_id: me.id,
      label: v.label || null,
      from_name: v.from_name,
      from_email: v.from_email,
      smtp_host: v.smtp_host,
      smtp_port: v.smtp_port,
      smtp_secure: v.smtp_secure,
      smtp_user: v.smtp_user,
      smtp_password_enc: encryptSecret(v.smtp_password, key),
      imap_host: v.imap_host,
      imap_port: v.imap_port,
      imap_secure: v.imap_secure,
      imap_enabled: v.imap_enabled,
    })
    .select("id")
    .single();
  if (error || !data) {
    return {
      ok: false,
      error: error?.code === "42501" ? "Лимит ящиков по тарифу исчерпан" : "Не удалось подключить ящик",
    };
  }
  revalidatePath("/app/channels");
  return { ok: true, id: data.id };
}

/** Своя строка (через RLS), иначе null. */
async function findOwn(id: string, ownerId: string) {
  const supabase = await createServerClient();
  const { data } = await supabase.from("email_accounts").select("id, owner_id, status").eq("id", id).maybeSingle();
  return data && data.owner_id === ownerId ? data : null;
}

export async function retryEmailVerify(id: string): Promise<EmailActionResult> {
  const me = await requireAccess();
  if (!idSchema.safeParse(id).success) return { ok: false, error: NOT_FOUND };
  const row = await findOwn(id, me.id);
  if (!row) return { ok: false, error: NOT_FOUND };
  if (row.status !== "error") return { ok: false, error: "Проверить снова можно только ящик с ошибкой" };

  const { data, error } = await createAdminClient()
    .from("email_accounts")
    .update({ status: "verifying", last_error: null })
    .eq("id", id)
    .eq("owner_id", me.id)
    .eq("status", "error")
    .select("id");
  if (error || !data?.length) return { ok: false, error: "Не удалось запустить проверку" };
  revalidatePath("/app/channels");
  return { ok: true, id };
}

export async function removeEmailAccount(id: string): Promise<EmailActionResult> {
  const me = await requireAccess();
  if (!idSchema.safeParse(id).success) return { ok: false, error: NOT_FOUND };
  const row = await findOwn(id, me.id);
  if (!row) return { ok: false, error: NOT_FOUND };

  const { data, error } = await createAdminClient()
    .from("email_accounts")
    .delete()
    .eq("id", id)
    .eq("owner_id", me.id)
    .select("id");
  if (error || !data?.length) return { ok: false, error: "Не удалось удалить ящик" };
  revalidatePath("/app/channels");
  return { ok: true, id };
}
