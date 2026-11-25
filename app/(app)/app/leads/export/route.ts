import { requireAccess } from "@/lib/access";
import { applyLeadFilters, EXPORT_LIMIT, parseLeadsQuery, toCsv, type MyLead } from "@/lib/leads";
import { createServerClient } from "@/lib/supabase/server";

// PostgREST отдаёт не больше 1000 строк за запрос (max_rows), поэтому читаем пачками.
const BATCH = 1000;

export async function GET(request: Request) {
  const me = await requireAccess();
  const query = parseLeadsQuery(new URL(request.url).searchParams);
  // Сессия самого клиента (RLS) + owner_id: админ тоже получает только свои.
  const supabase = await createServerClient();

  const rows: MyLead[] = [];
  while (rows.length < EXPORT_LIMIT) {
    const { data, error } = await applyLeadFilters(
      supabase.from("my_leads").select("*").eq("owner_id", me.id),
      query,
    )
      .order("created_at", { ascending: false })
      .order("lead_id")
      .range(rows.length, rows.length + BATCH - 1);
    if (error) return new Response("Не удалось сформировать файл", { status: 500 });
    rows.push(...(data ?? []));
    if ((data ?? []).length < BATCH) break;
  }

  const day = new Date().toISOString().slice(0, 10);
  return new Response(toCsv(rows.slice(0, EXPORT_LIMIT)), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="leads-${day}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
