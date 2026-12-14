import Link from "next/link";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAccess } from "@/lib/access";
import { campaignStatusLabel } from "@/lib/campaign";
import { EMAIL_ENABLED } from "@/lib/channels";
import { createServerClient } from "@/lib/supabase/server";
import { PERIOD_LABELS, accountStatusLabel, inPeriod, parsePeriod, percent, sumStats, type Period } from "@/lib/stats";

type SP = Promise<{ period?: string | string[] }>;

async function Stats({ searchParams }: { searchParams: SP }) {
  const period: Period = parsePeriod((await searchParams).period);
  const me = await requireAccess();
  const supabase = await createServerClient();
  const [stats, created, accounts] = await Promise.all([
    supabase.rpc("campaign_stats", { p_owner: me.id }),
    supabase.from("campaigns").select("id, created_at").eq("owner_id", me.id),
    supabase.rpc("account_stats", { p_owner: me.id }),
  ]);
  if (stats.error) throw new Error(`Не удалось загрузить статистику: ${stats.error.message}`);
  if (created.error) throw new Error(`Не удалось загрузить рассылки: ${created.error.message}`);
  if (accounts.error) throw new Error(`Не удалось загрузить номера и ящики: ${accounts.error.message}`);

  const shownAccounts = (accounts.data ?? []).filter((a) => EMAIL_ENABLED || a.kind === "wa");
  const now = new Date();
  const createdAt = new Map((created.data ?? []).map((c) => [c.id, c.created_at]));
  const rows = (stats.data ?? []).filter((r) => {
    const c = createdAt.get(r.campaign_id);
    return c ? inPeriod(c, period, now) : period === "all";
  });
  const t = sumStats(rows);

  const tiles: [string, string | number][] = [
    ["Отправлено", t.sent],
    ["Доставлено (WA)", t.delivered],
    ["Прочитано (WA)", t.read],
    ["Ответы", t.replied],
    ["% ответов", percent(t.replied, t.sent)],
    ["Отписки", t.unsubscribed],
    ["Ошибки", t.failed],
  ];

  return (
    <div className="space-y-5 sm:space-y-8">
      <div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Период">
          {(Object.keys(PERIOD_LABELS) as Period[]).map((p) => (
            <Button key={p} asChild size="sm" variant={p === period ? "default" : "outline"}>
              <Link href={p === "all" ? "/app/stats" : `/app/stats?period=${p}`} aria-current={p === period ? "true" : undefined}>
                {PERIOD_LABELS[p]}
              </Link>
            </Button>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Период — это рассылки, созданные за выбранное время.</p>
      </div>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map(([label, value]) => (
          <div key={label} className="rounded-lg border p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-xl font-semibold">{value}</dd>
          </div>
        ))}
      </dl>

      <section>
        <h2 className="mb-3 text-lg font-medium">Рассылки</h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Рассылка</TableHead>
              <TableHead>Статус</TableHead>
              <TableHead className="text-right">Отправлено</TableHead>
              <TableHead className="text-right">Доставлено</TableHead>
              <TableHead className="text-right">Прочитано</TableHead>
              <TableHead className="text-right">Ответы</TableHead>
              <TableHead className="text-right">% ответов</TableHead>
              <TableHead className="text-right">Отписки</TableHead>
              <TableHead className="text-right">Ошибки</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={9} className="text-center text-muted-foreground">
                  За этот период рассылок нет
                </TableCell>
              </TableRow>
            )}
            {rows.map((r) => (
              <TableRow key={r.campaign_id}>
                <TableCell>
                  <Link href={`/app/campaigns/${r.campaign_id}`} className="font-medium underline-offset-4 hover:underline">
                    {r.name}
                  </Link>
                </TableCell>
                <TableCell>{campaignStatusLabel(r.status)}</TableCell>
                <TableCell className="text-right">{r.sent}</TableCell>
                <TableCell className="text-right">{r.delivered}</TableCell>
                <TableCell className="text-right">{r.read}</TableCell>
                <TableCell className="text-right">{r.replied}</TableCell>
                <TableCell className="text-right">{percent(r.replied, r.sent)}</TableCell>
                <TableCell className="text-right">{r.unsubscribed}</TableCell>
                <TableCell className="text-right">{r.failed}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>

      <section>
        <h2 className="mb-3 text-lg font-medium">{EMAIL_ENABLED ? "Номера и ящики" : "Номера WhatsApp"}</h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Канал</TableHead>
              <TableHead>Аккаунт</TableHead>
              <TableHead>Статус</TableHead>
              <TableHead className="text-right">Сегодня отправлено / лимит</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shownAccounts.length === 0 && (
              <TableRow>
                <TableCell colSpan={4} className="text-center text-muted-foreground">
                  {EMAIL_ENABLED ? "Номеров и ящиков пока нет" : "Номеров пока нет"}
                </TableCell>
              </TableRow>
            )}
            {shownAccounts.map((a) => (
              <TableRow key={`${a.kind}:${a.account_id}`}>
                <TableCell>{a.kind === "wa" ? "WhatsApp" : "Email"}</TableCell>
                <TableCell>{a.label || a.phone || a.email}</TableCell>
                <TableCell>{accountStatusLabel(a.kind, a.status)}</TableCell>
                <TableCell className="text-right">
                  {a.sent_today} / {a.limit_today}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
    </div>
  );
}

export default function Page({ searchParams }: { searchParams: SP }) {
  return (
    <main className="mx-auto max-w-5xl p-4 sm:p-8">
      <h1 className="mb-4 sm:mb-6 text-2xl font-semibold sm:text-3xl">Статистика</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Загрузка…</p>}>
        <Stats searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
