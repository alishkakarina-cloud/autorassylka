import Link from "next/link";
import { Suspense } from "react";
import { requireAccess } from "@/lib/access";
import { createServerClient } from "@/lib/supabase/server";
import { StopListManager } from "./stop-list-manager";

async function Content() {
  const me = await requireAccess();
  const supabase = await createServerClient();
  const { data, error } = await supabase
    .from("stop_list")
    .select("id, value, kind, reason, created_at")
    .eq("owner_id", me.id)
    .order("created_at", { ascending: false })
    .limit(1000);
  if (error) throw new Error(`Не удалось загрузить стоп-лист: ${error.message}`);
  return <StopListManager rows={data ?? []} />;
}

export default function Page() {
  return (
    <main className="mx-auto max-w-3xl p-4 sm:p-8">
      <Link href="/app/campaigns" className="text-sm text-muted-foreground hover:underline">
        ← К рассылкам
      </Link>
      <h1 className="mt-2 text-2xl font-semibold sm:text-3xl">Стоп-лист</h1>
      <p className="mb-4 sm:mb-6 mt-1 text-sm text-muted-foreground">
        Этим адресам рассылка не отправляется. Сюда попадают и те, кто отписался сам.
      </p>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Загрузка…</p>}>
        <Content />
      </Suspense>
    </main>
  );
}
