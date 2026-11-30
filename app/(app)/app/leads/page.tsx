import Link from "next/link";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAccess } from "@/lib/access";
import { applyLeadFilters, PAGE_SIZE, parseLeadsQuery, sourcesLabel, type LeadsQuery, type MyLead } from "@/lib/leads";
import { createServerClient } from "@/lib/supabase/server";
import { EmptyState } from "../_components/empty-state";
import { LeadsFilters } from "./leads-filters";

type Raw = Record<string, string | string[] | undefined>;

const PARAM_KEYS = ["search", "q", "hasPhone", "hasWhatsapp", "hasEmail", "hasWebsite", "hasInstagram", "ratingMin"] as const;

function paramsString(q: LeadsQuery, page?: number): string {
  const p = new URLSearchParams();
  for (const k of PARAM_KEYS) {
    const v = q[k];
    if (v !== undefined && v !== "") p.set(k, String(v));
  }
  if (page && page > 1) p.set("page", String(page));
  return p.toString();
}

function Dash() {
  return <span className="text-muted-foreground">—</span>;
}

function Phone({ l }: { l: MyLead }) {
  if (!l.phone) return <Dash />;
  return (
    <span>
      {l.phone}
      {l.phone_is_mobile && (
        <Badge variant="secondary" className="ml-1.5">
          WhatsApp
        </Badge>
      )}
    </span>
  );
}

function Site({ url }: { url: string | null }) {
  if (!url) return <Dash />;
  const safe = /^https?:\/\//i.test(url);
  const label = url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
  return safe ? (
    <a href={url} target="_blank" rel="noopener noreferrer" className="break-all underline underline-offset-2">
      {label}
    </a>
  ) : (
    <span className="break-all">{label}</span>
  );
}

function Insta({ l }: { l: MyLead }) {
  if (!l.instagram) return <Dash />;
  const handle = l.instagram
    .replace(/^@/, "")
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, "")
    .replace(/\/$/, "");
  const followers = l.instagram_followers !== null ? ` · ${l.instagram_followers}` : "";
  return (
    <a
      href={`https://instagram.com/${encodeURIComponent(handle)}`}
      target="_blank"
      rel="noopener noreferrer"
      className="underline underline-offset-2"
    >
      @{handle}
      {followers}
    </a>
  );
}

function rating(l: MyLead): string {
  if (l.rating === null && l.reviews_count === null) return "—";
  return `${l.rating ?? "—"}${l.reviews_count !== null ? ` (${l.reviews_count})` : ""}`;
}

async function LeadsView({ searchParams }: { searchParams: Promise<Raw> }) {
  const me = await requireAccess();
  const query = parseLeadsQuery(await searchParams);
  const supabase = await createServerClient();
  const base = () =>
    // owner_id обязателен: админу вьюха отдаёт лидов всех клиентов
    applyLeadFilters(supabase.from("my_leads").select("*", { count: "exact" }).eq("owner_id", me.id), query)
      .order("created_at", { ascending: false })
      .order("lead_id");
  const load = (n: number) => base().range((n - 1) * PAGE_SIZE, n * PAGE_SIZE - 1);
  let current = query.page;
  let res = await load(current);
  if (current > 1 && (res.error?.code === "PGRST103" || (!res.error && (res.data ?? []).length === 0))) {
    // страница за пределами списка: показываем последнюю существующую
    const head = await applyLeadFilters(
      supabase.from("my_leads").select("lead_id", { count: "exact", head: true }).eq("owner_id", me.id),
      query,
    );
    if (head.error) throw new Error(`Не удалось загрузить клиентов: ${head.error.message}`);
    current = Math.max(1, Math.ceil((head.count ?? 0) / PAGE_SIZE));
    res = await load(current);
  }
  const { data, count, error } = res;
  if (error) throw new Error(`Не удалось загрузить клиентов: ${error.message}`);
  const rows = data ?? [];
  const total = count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const exportQs = paramsString(query);

  return (
    <>
      <LeadsFilters query={query} />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm">Всего: {total}</p>
        <Button asChild variant="outline" size="sm">
          <a href={`/app/leads/export${exportQs ? `?${exportQs}` : ""}`}>Скачать CSV</a>
        </Button>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          title="Здесь пока пусто"
          text="Клиенты появятся здесь, когда закончится поиск. Укажите, кого ищете и в каком городе, — остальное сделаем сами."
          href="/app/searches/new"
          action="Найти клиентов"
        />
      ) : (
        <>
          <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Название</TableHead>
                  <TableHead>Категория</TableHead>
                  <TableHead>Телефон</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Сайт</TableHead>
                  <TableHead>Instagram</TableHead>
                  <TableHead>Рейтинг</TableHead>
                  <TableHead>Источник</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((l) => (
                  <TableRow key={l.lead_id}>
                    <TableCell className="font-medium whitespace-normal">
                      {l.name}
                      {l.city && <div className="text-xs font-normal text-muted-foreground">{l.city}</div>}
                    </TableCell>
                    <TableCell className="whitespace-normal">{l.category ?? "—"}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      <Phone l={l} />
                    </TableCell>
                    <TableCell className="break-all whitespace-normal">{l.email ?? "—"}</TableCell>
                    <TableCell className="whitespace-normal">
                      <Site url={l.website} />
                    </TableCell>
                    <TableCell>
                      <Insta l={l} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{rating(l)}</TableCell>
                    <TableCell className="whitespace-normal">{sourcesLabel(l.sources) || "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <ul className="grid gap-3 md:hidden">
            {rows.map((l) => (
              <li key={l.lead_id} className="grid gap-1 rounded-lg border p-3 text-sm">
                <div className="font-medium">{l.name}</div>
                <div className="text-xs text-muted-foreground">
                  {[l.category, l.city].filter(Boolean).join(" · ") || "—"}
                </div>
                <div>
                  <Phone l={l} />
                </div>
                {l.email && <div className="break-all">{l.email}</div>}
                {l.website && <Site url={l.website} />}
                {l.instagram && <Insta l={l} />}
                <div className="text-xs text-muted-foreground">
                  Рейтинг: {rating(l)} · {sourcesLabel(l.sources) || "—"}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {pages > 1 && (
        <nav className="mt-4 flex items-center justify-between gap-3 text-sm" aria-label="Страницы">
          {current > 1 ? (
            <Button asChild variant="outline" size="sm">
              <Link href={`/app/leads?${paramsString(query, current - 1)}`}>← Назад</Link>
            </Button>
          ) : (
            <span />
          )}
          <span>
            Страница {current} из {pages}
          </span>
          {current < pages ? (
            <Button asChild variant="outline" size="sm">
              <Link href={`/app/leads?${paramsString(query, current + 1)}`}>Вперёд →</Link>
            </Button>
          ) : (
            <span />
          )}
        </nav>
      )}
    </>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Raw> }) {
  return (
    <main className="mx-auto max-w-6xl p-4 sm:p-8">
      <h1 className="mb-4 sm:mb-6 text-xl font-semibold sm:text-2xl">Мои клиенты</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Загрузка…</p>}>
        <LeadsView searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
