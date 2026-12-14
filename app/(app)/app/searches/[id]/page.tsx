import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireAccess } from "@/lib/access";
import { createServerClient } from "@/lib/supabase/server";
import { idSchema } from "@/lib/validation/search";
import { SearchDetail } from "../search-status";

async function Detail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requireAccess();
  if (!idSchema.safeParse(id).success) notFound();
  const supabase = await createServerClient();
  const { data, error } = await supabase.from("searches").select("*").eq("id", id).eq("owner_id", me.id).maybeSingle();
  if (error) throw new Error(`Не удалось загрузить поиск: ${error.message}`);
  if (!data) notFound();
  return <SearchDetail initialRow={data} />;
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main className="mx-auto max-w-3xl p-4 sm:p-8">
      <Link href="/app/searches" className="text-sm text-muted-foreground hover:underline">
        ← Мои поиски
      </Link>
      <h1 className="mt-2 mb-4 sm:mb-6 text-2xl font-semibold sm:text-3xl">Поиск клиентов</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Загрузка…</p>}>
        <Detail params={params} />
      </Suspense>
    </main>
  );
}
