"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAccess } from "@/lib/access";
import { createServerClient } from "@/lib/supabase/server";

export type ReplyResult = { ok: true } | { ok: false; error: string };

const NOT_FOUND = "Переписка не найдена";

const threadKeySchema = z.object({
  channel: z.enum(["whatsapp", "email"]),
  counterpart: z.string().trim().min(1, NOT_FOUND).max(320, NOT_FOUND),
});
const replyBodySchema = z
  .string()
  .trim()
  .min(1, "Введите текст ответа")
  .max(4000, "Ответ слишком длинный — не больше 4000 символов");

/** Ошибки защиты в базе (триггер inbox_messages) → понятный текст. */
function replyErrorText(message: string): string {
  if (message.includes("Адрес не существует")) return "Адрес не существует — отправлять ему нельзя";
  if (message.includes("Получатель отписался")) return "Получатель отписался — отправлять ему нельзя";
  if (message.includes("Слишком много ответов за сутки")) return "Слишком много ответов за сутки. Попробуйте завтра";
  if (message.includes("Переписка не найдена")) return NOT_FOUND;
  return "Не удалось отправить ответ. Попробуйте ещё раз";
}

function threadValues(counterpart: string): string[] {
  const v = counterpart.trim();
  return [...new Set([v, v.toLowerCase()])];
}

/** Ответ клиента в переписку: вставка исходящего queued, дальше его отправит воркер. */
export async function sendReply(threadKey: unknown, body: unknown): Promise<ReplyResult> {
  const me = await requireAccess();
  const key = threadKeySchema.safeParse(threadKey);
  if (!key.success) return { ok: false, error: NOT_FOUND };
  const text = replyBodySchema.safeParse(body);
  if (!text.success) return { ok: false, error: text.error.issues[0]?.message ?? "Введите текст ответа" };

  const supabase = await createServerClient();
  const { data, error } = await supabase
    .from("inbox_messages")
    .select("subject, wa_account_id, email_account_id, lead_id")
    .eq("owner_id", me.id)
    .eq("channel", key.data.channel)
    .in("counterpart", threadValues(key.data.counterpart))
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(100);
  if (error) {
    console.error("inbox sendReply load failed", error.code, error.message);
    return { ok: false, error: "Не удалось загрузить переписку. Попробуйте ещё раз" };
  }
  if (!data || data.length === 0) return { ok: false, error: NOT_FOUND };

  const last = data[0];
  const accountId = key.data.channel === "whatsapp" ? last.wa_account_id : last.email_account_id;
  if (!accountId) {
    return { ok: false, error: key.data.channel === "whatsapp" ? "Номер этой переписки удалён" : "Ящик этой переписки удалён" };
  }
  const leadId = data.find((m) => m.lead_id)?.lead_id ?? null;
  const lastSubject = data.find((m) => m.subject)?.subject ?? "";
  const subject = key.data.channel === "email" ? `Re: ${lastSubject.replace(/^(re:\s*)+/i, "").trim()}`.trim().slice(0, 500) : null;

  const { error: insErr } = await supabase.from("inbox_messages").insert({
    owner_id: me.id,
    channel: key.data.channel,
    wa_account_id: key.data.channel === "whatsapp" ? accountId : null,
    email_account_id: key.data.channel === "email" ? accountId : null,
    direction: "out",
    counterpart: key.data.counterpart,
    lead_id: leadId,
    subject,
    body: text.data,
  });
  if (insErr) {
    console.error("inbox sendReply insert failed", insErr.code, insErr.message);
    return { ok: false, error: replyErrorText(insErr.message) };
  }
  revalidatePath("/app/inbox");
  return { ok: true };
}

/** Пометить входящие переписки прочитанными. */
export async function markThreadRead(threadKey: unknown): Promise<ReplyResult> {
  const me = await requireAccess();
  const key = threadKeySchema.safeParse(threadKey);
  if (!key.success) return { ok: false, error: NOT_FOUND };
  const supabase = await createServerClient();
  const { error } = await supabase
    .from("inbox_messages")
    .update({ read_at: new Date().toISOString() })
    .eq("owner_id", me.id)
    .eq("channel", key.data.channel)
    .in("counterpart", threadValues(key.data.counterpart))
    .eq("direction", "in")
    .is("read_at", null);
  if (error) {
    console.error("inbox markThreadRead failed", error.code, error.message);
    return { ok: false, error: "Не удалось отметить прочитанным" };
  }
  revalidatePath("/app/inbox");
  return { ok: true };
}
