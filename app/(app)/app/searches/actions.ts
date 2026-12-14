"use server";

import { revalidatePath } from "next/cache";
import { requireAccess } from "@/lib/access";
import { createAdminClient } from "@/lib/supabase/admin";
import { createServerClient } from "@/lib/supabase/server";
import { idSchema, searchSchema, type SearchInput } from "@/lib/validation/search";
import type { Json } from "@/lib/supabase/types";

export type SearchActionResult = { ok: true; id: string } | { ok: false; error: string };

const NOT_FOUND = "Поиск не найден";
const LOAD_FAILED = "Не удалось загрузить поиск. Попробуйте ещё раз";

async function insertSearch(ownerId: string, input: SearchInput): Promise<SearchActionResult> {
  const supabase = await createServerClient();
  const { data: quota } = await supabase.rpc("lead_quota_left", { p_owner: ownerId });
  if (quota === 0) return { ok: false, error: "Лимит клиентов на этот месяц исчерпан" };
  // Клиентский ключ: RLS сама проверяет доступ и владельца
  const { data, error } = await supabase
    .from("searches")
    .insert({
      owner_id: ownerId,
      niche: input.niche,
      offer: input.offer ? input.offer : null,
      country: input.country,
      city: input.city,
      sources: input.sources,
      filters: input.filters as Json,
      max_leads: input.max_leads,
    })
    .select("id")
    .single();
  if (error || !data) {
    if (error?.code === "P0001" || error?.message?.includes("Слишком много активных поисков")) {
      return { ok: false, error: "У вас уже 3 активных поиска. Дождитесь завершения или отмените один." };
    }
    console.error("createSearch insert failed", error?.code, error?.message);
    return { ok: false, error: "Не удалось создать поиск. Попробуйте ещё раз" };
  }
  revalidatePath("/app/searches");
  return { ok: true, id: data.id };
}

export async function createSearch(input: unknown): Promise<SearchActionResult> {
  const me = await requireAccess();
  const parsed = searchSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Проверьте поля формы" };
  return insertSearch(me.id, parsed.data);
}

async function findOwn(id: string, ownerId: string) {
  const supabase = await createServerClient();
  const { data, error } = await supabase.from("searches").select("*").eq("id", id).maybeSingle();
  if (error) {
    console.error("searches findOwn failed", error.code, error.message);
    return "error" as const;
  }
  return data && data.owner_id === ownerId ? data : null;
}

export async function cancelSearch(id: string): Promise<SearchActionResult> {
  const me = await requireAccess();
  if (!idSchema.safeParse(id).success) return { ok: false, error: NOT_FOUND };
  const row = await findOwn(id, me.id);
  if (row === "error") return { ok: false, error: LOAD_FAILED };
  if (!row) return { ok: false, error: NOT_FOUND };
  if (row.status !== "queued" && row.status !== "running") {
    return { ok: false, error: "Отменить можно только поиск в очереди или в процессе" };
  }
  const admin = createAdminClient();
  if (row.status === "queued") {
    const { data } = await admin
      .from("searches")
      .update({ status: "cancelled", finished_at: new Date().toISOString() })
      .eq("id", id)
      .eq("owner_id", me.id)
      .eq("status", "queued")
      .select("id");
    if (data?.length) {
      revalidatePath("/app/searches");
      return { ok: true, id };
    }
    // за это время сборщик успел взять поиск — просим остановить
  }
  const { data, error } = await admin
    .from("searches")
    .update({ cancel_requested: true })
    .eq("id", id)
    .eq("owner_id", me.id)
    .eq("status", "running")
    .select("id");
  if (error || !data?.length) return { ok: false, error: "Поиск уже завершился" };
  revalidatePath("/app/searches");
  return { ok: true, id };
}

export async function repeatSearch(id: string): Promise<SearchActionResult> {
  const me = await requireAccess();
  if (!idSchema.safeParse(id).success) return { ok: false, error: NOT_FOUND };
  const row = await findOwn(id, me.id);
  if (row === "error") return { ok: false, error: LOAD_FAILED };
  if (!row) return { ok: false, error: NOT_FOUND };
  const parsed = searchSchema.safeParse({
    niche: row.niche,
    country: row.country,
    city: row.city,
    sources: row.sources,
    filters: row.filters ?? {},
    max_leads: row.max_leads,
  });
  if (!parsed.success) return { ok: false, error: "Параметры этого поиска больше не подходят. Создайте новый" };
  return insertSearch(me.id, parsed.data);
}
