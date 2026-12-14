import { createServerClient } from "@/lib/supabase/server";
import type { SearchOption, WaNumber } from "./campaign-wizard";

/** Данные для мастера рассылки: списки поиска (с числом компаний с WhatsApp) и подключённые номера. */
export async function loadWizardData(ownerId: string): Promise<{ searches: SearchOption[]; numbers: WaNumber[] }> {
  const supabase = await createServerClient();
  const [searches, stats] = await Promise.all([
    supabase
      .from("searches")
      .select("id, niche, city, status, added_count, ai_research, offer")
      .eq("owner_id", ownerId)
      .order("created_at", { ascending: false })
      .limit(100),
    supabase.rpc("account_stats", { p_owner: ownerId }),
  ]);

  const waBySearch = new Map<string, number>();
  const PAGE = 1000;
  for (let from = 0; from < 10 * PAGE; from += PAGE) {
    const { data, error } = await supabase
      .from("my_leads")
      .select("search_id")
      .eq("owner_id", ownerId)
      .eq("phone_is_mobile", true)
      .order("lead_id")
      .range(from, from + PAGE - 1);
    if (error) break;
    for (const r of data ?? []) if (r.search_id) waBySearch.set(r.search_id, (waBySearch.get(r.search_id) ?? 0) + 1);
    if ((data?.length ?? 0) < PAGE) break;
  }

  return {
    searches: (searches.data ?? []).map((s) => ({ ...s, wa_count: waBySearch.get(s.id) ?? 0 })),
    numbers: (stats.data ?? [])
      .filter((a) => a.kind === "wa" && a.status === "connected")
      .map((a) => ({ phone: a.phone, limitToday: a.limit_today })),
  };
}
