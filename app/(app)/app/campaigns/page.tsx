import Link from "next/link";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { requireAccess } from "@/lib/access";
import { CHANNEL_LABELS, campaignStatusLabel } from "@/lib/campaign";
import { createServerClient } from "@/lib/supabase/server";
import { EmptyState } from "../_components/empty-state";

const fmtDate = (s: string | null) =>
  s
    ? new Date(s).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" })
    : "";

function variant(status: string): "default" | "secondary" | "destructive" | "outline" {
  if (status === "done") return "default";
  if (status === "cancelled") return "secondary";
  return "outline";
}

async function List() {
  const me = await requireAccess();
  const supabase = await createServerClient();
  const { data, error } = await supabase
    .from("campaigns")
    .select("id, name, channel, status, total, created_at")
    .eq("owner_id", me.id)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw new Error(`Не удалось загрузить рассылки: ${error.message}`);
  const rows = data ?? [];
  if (rows.length === 0) {
    return (
      <EmptyState
        title="Рассылок пока нет"
        text="Рассылка — это сообщение в WhatsApp сразу многим вашим клиентам. Создайте первую за 4 простых шага."
        href="/app/campaigns/new"
        action="Создать рассылку"
      />
    );
  }
  const sentById = new Map<string, number>();
  await Promise.all(
    rows
      .filter((r) => r.status !== "draft")
      .map(async (r) => {
        const { count } = await supabase
          .from("campaign_messages")
          .select("id", { count: "exact", head: true })
          .eq("campaign_id", r.id)
          .eq("status", "sent");
        sentById.set(r.id, count ?? 0);
      }),
  );
  return (
    <ul className="space-y-2 sm:space-y-3">
      {rows.map((r) => (
        <li key={r.id}>
          <Link
            href={`/app/campaigns/${r.id}`}
            className="block rounded-lg border p-3 transition-colors sm:p-4 hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">{r.name}</span>
              <Badge variant={variant(r.status)}>{campaignStatusLabel(r.status)}</Badge>
            </div>
            <p className="mt-0.5 truncate text-xs text-muted-foreground sm:text-sm">
              {[
                CHANNEL_LABELS[r.channel] ?? r.channel,
                r.status !== "draft" ? `Отправлено ${sentById.get(r.id) ?? 0} / ${r.total}` : null,
                fmtDate(r.created_at),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function Page() {
  return (
    <main className="mx-auto max-w-3xl p-4 sm:p-8">
      <div className="mb-4 sm:mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold sm:text-3xl">Рассылки</h1>
        <div className="flex gap-2">
          <Button asChild variant="outline">
            <Link href="/app/campaigns/stop-list">Стоп-лист</Link>
          </Button>
          <Button asChild>
            <Link href="/app/campaigns/new">Создать рассылку</Link>
          </Button>
        </div>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Загрузка…</p>}>
        <List />
      </Suspense>
    </main>
  );
}
