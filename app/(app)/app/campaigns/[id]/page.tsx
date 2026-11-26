import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireAccess } from "@/lib/access";
import { campaignWarnings } from "@/lib/campaign";
import { createServerClient } from "@/lib/supabase/server";
import { idSchema } from "@/lib/validation/search";
import { CampaignForm } from "../campaign-form";
import { CampaignStatus } from "./campaign-status";

const STATUSES = ["pending", "sent", "failed", "skipped"] as const;

async function Detail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requireAccess();
  if (!idSchema.safeParse(id).success) notFound();
  const supabase = await createServerClient();
  const { data: row, error } = await supabase
    .from("campaigns")
    .select("*")
    .eq("id", id)
    .eq("owner_id", me.id)
    .maybeSingle();
  if (error) throw new Error(`Не удалось загрузить кампанию: ${error.message}`);
  if (!row) notFound();

  if (row.status === "draft") {
    const { data: searches } = await supabase
      .from("searches")
      .select("id, niche, city, status, added_count")
      .eq("owner_id", me.id)
      .order("created_at", { ascending: false })
      .limit(100);
    return <CampaignForm searches={searches ?? []} initial={row} />;
  }

  const [counts, wa, email, searches] = await Promise.all([
    Promise.all(
      STATUSES.map(async (s) => {
        const { count } = await supabase
          .from("campaign_messages")
          .select("id", { count: "exact", head: true })
          .eq("campaign_id", id)
          .eq("status", s);
        return [s, count ?? 0] as const;
      }),
    ),
    supabase.from("wa_accounts").select("phone, status, paused_until").eq("owner_id", me.id),
    supabase.from("email_accounts").select("from_email, status, paused_until").eq("owner_id", me.id),
    row.search_ids.length
      ? supabase.from("searches").select("id, niche, city").eq("owner_id", me.id).in("id", row.search_ids)
      : Promise.resolve({ data: [] as { id: string; niche: string; city: string }[] }),
  ]);
  const warnings = campaignWarnings({
    campaign: row,
    waAccounts: wa.data ?? [],
    emailAccounts: email.data ?? [],
    now: new Date(),
  });
  return (
    <CampaignStatus
      row={row}
      counts={Object.fromEntries(counts) as Record<(typeof STATUSES)[number], number>}
      warnings={warnings}
      searchNames={(searches.data ?? []).map((s) => `${s.niche} · ${s.city}`)}
    />
  );
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main className="mx-auto max-w-3xl p-4 sm:p-8">
      <Link href="/app/campaigns" className="text-sm text-muted-foreground hover:underline">
        ← Все кампании
      </Link>
      <h1 className="mt-2 mb-6 text-2xl font-semibold">Кампания</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Загрузка…</p>}>
        <Detail params={params} />
      </Suspense>
    </main>
  );
}
