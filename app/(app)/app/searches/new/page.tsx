import Link from "next/link";
import { Suspense } from "react";
import { requireAccess } from "@/lib/access";
import { createServerClient } from "@/lib/supabase/server";
import { SearchForm } from "./search-form";

async function Form() {
  const me = await requireAccess();
  const supabase = await createServerClient();
  const { data } = await supabase.rpc("lead_quota_left", { p_owner: me.id });
  return <SearchForm quotaLeft={typeof data === "number" ? data : null} />;
}

export default function Page() {
  return (
    <main className="mx-auto max-w-2xl p-4 sm:p-8">
      <Link href="/app/searches" className="text-sm text-muted-foreground hover:underline">
        ← Мои поиски
      </Link>
      <h1 className="mt-2 mb-4 sm:mb-6 text-2xl font-semibold sm:text-3xl">Найти клиентов</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Загрузка…</p>}>
        <Form />
      </Suspense>
    </main>
  );
}
