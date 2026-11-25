import { requireAccess } from "@/lib/access";
import { applyLeadFilters, EXPORT_LIMIT, parseLeadsQuery, toCsv } from "@/lib/leads";
import { createServerClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const me = await requireAccess();
  const query = parseLeadsQuery(new URL(request.url).searchParams);
  // Сессия самого клиента (RLS) + owner_id: админ тоже получает только свои.
  const supabase = await createServerClient();
  const { data, error } = await applyLeadFilters(
    supabase.from("my_leads").select("*").eq("owner_id", me.id),
    query,
  )
    .order("created_at", { ascending: false })
    .order("lead_id")
    .limit(EXPORT_LIMIT);
  if (error) return new Response("Не удалось сформировать файл", { status: 500 });

  const day = new Date().toISOString().slice(0, 10);
  return new Response(toCsv(data ?? []), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="leads-${day}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
