"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { createBrowserClient } from "@/lib/supabase/browser";
import {
  COUNTRY_LABELS,
  SOURCE_LABELS,
  describeFilters,
  isActive,
  searchErrorText,
  searchHint,
  searchStatusLabel,
  type SearchRow,
} from "@/lib/search";
import { cancelSearch, repeatSearch } from "./actions";
import { EmptyState } from "../_components/empty-state";

const POLL_MS = 5000;

function variant(status: string): "default" | "secondary" | "destructive" | "outline" {
  if (status === "done") return "default";
  if (status === "failed") return "destructive";
  if (status === "cancelled") return "secondary";
  return "outline";
}

export function StatusBadge({ status }: { status: string }) {
  return <Badge variant={variant(status)}>{searchStatusLabel(status)}</Badge>;
}

const fmtDate = (s: string | null) =>
  s
    ? new Date(s).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" })
    : "";

/** Подгружает строки заново раз в 5 секунд, пока есть поиски в очереди или в процессе. */
function useSearchRows(
  initial: SearchRow[],
  load: (c: ReturnType<typeof createBrowserClient>) => Promise<SearchRow[] | null>,
) {
  const supabase = useMemo(() => createBrowserClient(), []);
  const [rows, setRows] = useState(initial);
  const [prevInitial, setPrevInitial] = useState(initial);
  if (prevInitial !== initial) {
    // сервер прислал свежие данные (router.refresh) — берём их
    setPrevInitial(initial);
    setRows(initial);
  }
  const busy = rows.some((r) => isActive(r.status));
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(async () => {
      try {
        const data = await load(supabase);
        if (data) setRows(data);
      } catch {
        // сеть моргнула — попробуем в следующий раз
      }
    }, POLL_MS);
    return () => clearInterval(t);
  }, [busy, supabase, load]);
  return rows;
}

export function SearchesList({ ownerId, initialRows }: { ownerId: string; initialRows: SearchRow[] }) {
  const load = useMemo(
    () => async (c: ReturnType<typeof createBrowserClient>) => {
      const { data } = await c
        .from("searches")
        .select("*")
        .eq("owner_id", ownerId)
        .order("created_at", { ascending: false })
        .limit(100);
      return data;
    },
    [ownerId],
  );
  const rows = useSearchRows(initialRows, load);

  if (rows.length === 0) {
    return (
      <EmptyState
        title="Вы ещё никого не искали"
        text="Напишите, кого ищете (например, «кофейня») и в каком городе. Мы соберём компании с телефонами."
        href="/app/searches/new"
        action="Найти клиентов"
      />
    );
  }
  return (
    <ul className="space-y-2 sm:space-y-3">
      {rows.map((r) => (
        <li key={r.id}>
          <Link
            href={`/app/searches/${r.id}`}
            className="block card-soft p-3 transition-colors sm:p-4 hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">
                {r.niche} · {r.city}
              </span>
              <StatusBadge status={r.status} />
            </div>
            <p className="mt-0.5 truncate text-xs text-muted-foreground sm:text-sm">
              {[
                r.sources.map((s) => SOURCE_LABELS[s] ?? s).join(", "),
                `Найдено ${r.found_count}, добавлено ${r.added_count}`,
                fmtDate(r.created_at),
              ].join(" · ")}
            </p>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Hint({ row }: { row: SearchRow }) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const first = setTimeout(() => setNow(new Date()), 0);
    const t = setInterval(() => setNow(new Date()), 15000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, []);
  const hint = now ? searchHint(row, now) : null;
  if (hint === "waiting") {
    return (
      <p className="rounded-md border p-3 text-sm text-muted-foreground">
        В очереди — сейчас идёт другой сбор, ваш начнётся автоматически.
      </p>
    );
  }
  if (hint !== "scraper-unavailable") return null;
  return (
    <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
      Поиск стоит в очереди очень долго — похоже, сборщик сейчас не отвечает. Можно подождать или отменить поиск и
      повторить позже.
    </p>
  );
}

export function SearchDetail({ initialRow }: { initialRow: SearchRow }) {
  const router = useRouter();
  const id = initialRow.id;
  const initial = useMemo(() => [initialRow], [initialRow]);
  const load = useMemo(
    () => async (c: ReturnType<typeof createBrowserClient>) => {
      const { data } = await c.from("searches").select("*").eq("id", id).maybeSingle();
      return data ? [data] : null;
    },
    [id],
  );
  const rows = useSearchRows(initial, load);
  const r = rows[0] ?? initialRow;
  const [pending, startTransition] = useTransition();
  const filters = describeFilters(r.filters);
  const active = isActive(r.status);

  const onCancel = () =>
    startTransition(async () => {
      const res = await cancelSearch(r.id);
      if (!res.ok) toast.error(res.error);
      else toast.success(r.status === "queued" ? "Поиск отменён" : "Останавливаем сбор — это займёт немного времени");
      router.refresh();
    });
  const onRepeat = () =>
    startTransition(async () => {
      const res = await repeatSearch(r.id);
      if (!res.ok) toast.error(res.error);
      else {
        toast.success("Новый поиск создан");
        router.push(`/app/searches/${res.id}`);
      }
    });

  const pct = Math.min(100, (r.added_count / Math.max(1, r.max_leads)) * 100);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge status={r.status} />
        {r.cancel_requested && active && <span className="text-sm text-muted-foreground">Останавливаем…</span>}
      </div>
      <Hint row={r} />
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-muted-foreground">Ниша</dt>
        <dd>{r.niche}</dd>
        <dt className="text-muted-foreground">Где</dt>
        <dd>
          {r.city}, {COUNTRY_LABELS[r.country] ?? r.country}
        </dd>
        <dt className="text-muted-foreground">Источники</dt>
        <dd>{r.sources.map((s) => SOURCE_LABELS[s] ?? s).join(", ")}</dd>
        <dt className="text-muted-foreground">Фильтры</dt>
        <dd>{filters.length ? filters.join("; ") : "без фильтров"}</dd>
        <dt className="text-muted-foreground">Лимит</dt>
        <dd>{r.max_leads}</dd>
        <dt className="text-muted-foreground">Создан</dt>
        <dd>{fmtDate(r.created_at)}</dd>
        {r.finished_at && (
          <>
            <dt className="text-muted-foreground">Завершён</dt>
            <dd>{fmtDate(r.finished_at)}</dd>
          </>
        )}
      </dl>
      <div>
        <p className="mb-1 text-sm">
          Найдено {r.found_count} · добавлено {r.added_count} из {r.max_leads}
        </p>
        <div
          className="h-2 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-label="Прогресс поиска"
          aria-valuemin={0}
          aria-valuemax={r.max_leads}
          aria-valuenow={Math.min(r.added_count, r.max_leads)}
        >
          <div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
        </div>
      </div>
      {active && (
        <p className="rounded-md bg-muted/60 p-3 text-sm">
          Обычно занимает 10–20 минут. Можно закрыть страницу — поиск идёт сам.
        </p>
      )}
      {r.note && <p className="text-sm text-muted-foreground">{r.note}</p>}
      {r.error && (
        <p className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">
          {searchErrorText(r.error)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {active && (
          <Button variant="outline" onClick={onCancel} disabled={pending || r.cancel_requested}>
            Отменить
          </Button>
        )}
        <Button variant="outline" onClick={onRepeat} disabled={pending}>
          Повторить
        </Button>
        <Button asChild variant="outline">
          <Link href={`/app/leads?search=${r.id}`}>Разбор компаний</Link>
        </Button>
        <Button asChild>
          <Link href={`/app/campaigns/new?search=${r.id}`}>Написать лучшим</Link>
        </Button>
      </div>
    </div>
  );
}
