import Link from "next/link";
import { Suspense } from "react";
import { requireAccess } from "@/lib/access";
import { createServerClient } from "@/lib/supabase/server";
import { CampaignForm } from "../campaign-form";

async function Form() {
  const me = await requireAccess();
  const supabase = await createServerClient();
  const { data } = await supabase
    .from("searches")
    .select("id, niche, city, status, added_count")
    .eq("owner_id", me.id)
    .order("created_at", { ascending: false })
    .limit(100);
  return <CampaignForm searches={data ?? []} />;
}

export default function Page() {
  return (
    <main className="mx-auto max-w-2xl p-4 sm:p-8">
      <Link href="/app/campaigns" className="text-sm text-muted-foreground hover:underline">
        ← Все кампании
      </Link>
      <h1 className="mt-2 mb-6 text-2xl font-semibold">Новая кампания</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Загрузка…</p>}>
        <Form />
      </Suspense>
    </main>
  );
}
