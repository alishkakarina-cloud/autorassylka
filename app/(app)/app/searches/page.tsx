import Link from "next/link";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { requireAccess } from "@/lib/access";
import { createServerClient } from "@/lib/supabase/server";
import { SearchesList } from "./search-status";

async function List() {
  const me = await requireAccess();
  const supabase = await createServerClient();
  const { data, error } = await supabase
    .from("searches")
    .select("*")
    .eq("owner_id", me.id)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw new Error(`Не удалось загрузить список: ${error.message}`);
  return <SearchesList ownerId={me.id} initialRows={data ?? []} />;
}

export default function Page() {
  return (
    <main className="mx-auto max-w-3xl p-4 sm:p-8">
      <div className="mb-4 sm:mb-6 flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold sm:text-3xl">Найти клиентов</h1>
        <Button asChild>
          <Link href="/app/searches/new">Найти клиентов</Link>
        </Button>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Загрузка…</p>}>
        <List />
      </Suspense>
    </main>
  );
}
