import Link from "next/link";
import { Suspense } from "react";
import { Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { requireAccess } from "@/lib/access";
import { aiSummary, applyLeadFilters, PAGE_SIZE, parseLeadsQuery, sourcesLabel, type LeadsQuery, type MyLead } from "@/lib/leads";
import { createServerClient } from "@/lib/supabase/server";
import { EmptyState } from "../_components/empty-state";
import { LeadsFilters } from "./leads-filters";

type Raw = Record<string, string | string[] | undefined>;

const PARAM_KEYS = ["search", "q", "hasPhone", "hasWhatsapp", "hasEmail", "hasWebsite", "hasInstagram", "ratingMin", "aiMin"] as const;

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


function scoreTone(n: number) {
  return n >= 7
    ? { ring: "text-success", label: "Подходит" }
    : n >= 4
      ? { ring: "text-warning", label: "Возможно" }
      : { ring: "text-muted-foreground", label: "Не то" };
}

function AiScore({ l }: { l: MyLead }) {
  if (l.ai_score === null) {
    return (
      <div className="flex w-16 shrink-0 flex-col items-center gap-1 text-center" title={l.ai_researched_at ? "ИИ не смог изучить компанию" : "ИИ ещё изучает эту компанию"}>
        <span className="flex size-14 items-center justify-center rounded-full border border-dashed text-xs text-muted-foreground">{l.ai_researched_at ? "—" : "…"}</span>
        <span className="text-[11px] text-muted-foreground">{l.ai_researched_at ? "не удалось" : "изучаем"}</span>
      </div>
    );
  }
  const t = scoreTone(l.ai_score);
  const r = 24;
  const c = 2 * Math.PI * r;
  return (
    <div className="flex w-16 shrink-0 flex-col items-center gap-1 text-center" title="Оценка ИИ: насколько компания подходит под ваше предложение">
      <div className={`relative flex size-14 items-center justify-center ${t.ring}`}>
        <svg viewBox="0 0 56 56" className="absolute inset-0 -rotate-90" aria-hidden="true">
          <circle cx="28" cy="28" r={r} fill="none" stroke="currentColor" strokeOpacity="0.15" strokeWidth="4" />
          <circle cx="28" cy="28" r={r} fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - l.ai_score / 10)} />
        </svg>
        <span className="text-lg font-semibold tabular-nums text-foreground">{l.ai_score}</span>
      </div>
      <span className={`text-[11px] font-medium ${t.ring}`}>{t.label}</span>
    </div>
  );
}

function AiBlock({ l }: { l: MyLead }) {
  if (l.ai_score === null) return null;
  const s = aiSummary(l.ai_summary);
  if (!s.activity && !s.reason && !l.ai_hook) return null;
  return (
    <div className="ai-glow mt-3 space-y-1.5 rounded-xl p-3 text-sm">
      <p className="flex items-center gap-1.5 text-xs font-semibold text-accent-foreground">
        <Sparkles className="size-3.5" aria-hidden="true" /> Разбор ИИ
      </p>
      {s.activity && <p>{s.activity}</p>}
      {s.reason && <p className="text-muted-foreground">{s.reason}</p>}
      {s.pto_signals.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {s.pto_signals.slice(0, 4).map((x) => (
            <span key={x} className="rounded-full bg-white/80 px-2 py-0.5 text-xs ring-1 ring-border">{x}</span>
          ))}
        </div>
      )}
      {l.ai_hook && <p className="border-l-2 border-primary/40 pl-2 text-xs italic text-muted-foreground">Первая фраза: «{l.ai_hook}»</p>}
    </div>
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
      .order("ai_score", { ascending: false, nullsFirst: false })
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
        <ul className="grid gap-3">
          {rows.map((l) => (
            <li key={l.lead_id} className="card-soft p-4 sm:p-5">
              <div className="flex items-start gap-4">
                <AiScore l={l} />
                <div className="min-w-0 flex-1">
                  <h3 className="text-base font-semibold leading-snug">{l.name}</h3>
                  <p className="text-xs text-muted-foreground">
                    {[l.category, l.city].filter(Boolean).join(" · ") || "—"}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                    <Phone l={l} />
                    {l.website && <Site url={l.website} />}
                    {l.instagram && <Insta l={l} />}
                    {l.email && <span className="break-all">{l.email}</span>}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Рейтинг: {rating(l)} · {sourcesLabel(l.sources) || "—"}
                  </p>
                </div>
              </div>
              <AiBlock l={l} />
            </li>
          ))}
        </ul>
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
      <div className="mb-5 sm:mb-6">
        <h1 className="text-2xl font-semibold sm:text-3xl">Разбор компаний</h1>
        <p className="text-sm text-muted-foreground">ИИ изучил каждую компанию и поставил оценку: чем выше, тем лучше она подходит вам.</p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Загрузка…</p>}>
        <LeadsView searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
