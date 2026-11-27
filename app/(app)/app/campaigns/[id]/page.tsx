import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireAccess } from "@/lib/access";
import { campaignWarnings, remainingToday, usageDay } from "@/lib/campaign";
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

  const day = usageDay(new Date());
  const [counts, wa, email, searches, usage, sentTotal, cstats] = await Promise.all([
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
    supabase
      .from("wa_accounts")
      .select("id, phone, status, paused_until, daily_limit, warmup_started_at, connected_at, created_at")
      .eq("owner_id", me.id),
    supabase.from("email_accounts").select("id, from_email, status, paused_until, daily_limit").eq("owner_id", me.id),
    row.search_ids.length
      ? supabase.from("searches").select("id, niche, city").eq("owner_id", me.id).in("id", row.search_ids)
      : Promise.resolve({ data: [] as { id: string; niche: string; city: string }[] }),
    supabase.from("usage_daily").select("account_kind, account_id, sent").eq("owner_id", me.id).eq("day", day),
    supabase.rpc("messages_sent_today", { p_owner: me.id, p_day: day }),
    supabase.rpc("campaign_stats", { p_owner: me.id }),
  ]);
  // Ошибка запроса — это ошибка, а не «нет номеров»
  if (wa.error) throw new Error(`Не удалось загрузить номера: ${wa.error.message}`);
  if (email.error) throw new Error(`Не удалось загрузить почтовые ящики: ${email.error.message}`);
  if (usage.error) throw new Error(`Не удалось загрузить счётчики отправки: ${usage.error.message}`);
  if (sentTotal.error) throw new Error(`Не удалось загрузить счётчики отправки: ${sentTotal.error.message}`);
  if (cstats.error) throw new Error(`Не удалось загрузить статистику: ${cstats.error.message}`);
  const mine = (cstats.data ?? []).find((s) => s.campaign_id === id);
  const sent = new Map((usage.data ?? []).map((u) => [`${u.account_kind}:${u.account_id}`, u.sent]));
  const now = new Date();
  const waAccounts = (wa.data ?? []).map((w) => ({ ...w, sent_today: sent.get(`wa:${w.id}`) ?? 0 }));
  const emailAccounts = (email.data ?? []).map((e) => ({ ...e, sent_today: sent.get(`email:${e.id}`) ?? 0 }));
  const usageInfo = { tariffLimit: me.max_messages_day, sentToday: sentTotal.data ?? 0 };
  const warnings = campaignWarnings({ campaign: row, waAccounts, emailAccounts, usage: usageInfo, now });
  const remaining = ["scheduled", "running", "paused"].includes(row.status)
    ? remainingToday({ campaign: row, waAccounts, emailAccounts, usage: usageInfo, now })
    : null;
  return (
    <CampaignStatus
      row={row}
      counts={Object.fromEntries(counts) as Record<(typeof STATUSES)[number], number>}
      extra={
        mine
          ? { delivered: mine.delivered, read: mine.read, replied: mine.replied, unsubscribed: mine.unsubscribed }
          : null
      }
      warnings={warnings}
      remainingToday={remaining}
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
