"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Mail, MessageCircle } from "lucide-react";
import { EMAIL_ENABLED } from "@/lib/channels";
import { Input } from "@/components/ui/input";
import {
  FILTER_LABELS,
  channelLabel,
  filterThreads,
  formatTime,
  threadKey,
  threadTitle,
  type InboxFilter,
} from "@/lib/inbox";
import { cn } from "@/lib/utils";
import { ThreadView } from "./thread-view";

export type ThreadRow = {
  account_id: string | null;
  campaign_id: string | null;
  channel: string | null;
  counterpart: string | null;
  last_at: string | null;
  last_body: string | null;
  last_direction: string | null;
  lead_id: string | null;
  lead_name: string | null;
  unread_count: number | null;
};

const POLL_MS = 10000;

export function InboxView({
  ownerId,
  threads,
  selected,
}: {
  ownerId: string;
  threads: ThreadRow[];
  selected: { channel: "whatsapp" | "email"; counterpart: string } | null;
}) {
  const router = useRouter();
  const [filter, setFilter] = useState<InboxFilter>("all");
  const [search, setSearch] = useState("");
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    const first = setTimeout(() => setNow(new Date()), 0);
    const t = setInterval(() => {
      setNow(new Date());
      router.refresh(); // обновляет список и бейдж в меню
    }, POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [router]);

  const visible = useMemo(() => filterThreads(threads, filter, search), [threads, filter, search]);
  const selectedKey = selected ? threadKey(selected.channel, selected.counterpart) : null;
  const selectedThread = selected
    ? (threads.find(
        (t) => t.channel === selected.channel && t.counterpart?.toLowerCase() === selected.counterpart.toLowerCase(),
      ) ?? null)
    : null;

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] md:h-screen">
      <section
        aria-label="Переписки"
        className={cn("w-full min-w-0 flex-col border-r md:flex md:w-80 md:shrink-0 lg:w-96", selected ? "hidden" : "flex")}
      >
        <div className="space-y-3 border-b p-4">
          <h1 className="text-xl font-semibold">Ответы</h1>
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск по имени или адресу"
            aria-label="Поиск по переписке"
            maxLength={100}
          />
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Фильтр переписок">
            {(Object.keys(FILTER_LABELS) as InboxFilter[]).filter((f) => EMAIL_ENABLED || f !== "email").map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
                className={cn(
                  "min-h-8 rounded-full border px-3 text-xs font-medium transition-colors",
                  filter === f ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted",
                )}
              >
                {FILTER_LABELS[f]}
              </button>
            ))}
          </div>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {visible.length === 0 && (
            <li className="p-4 text-sm text-muted-foreground">
              {threads.length === 0 ? (
                <>
                  <p>Ответов пока нет. Когда клиенты ответят на вашу рассылку, вы увидите это здесь.</p>
                  <Link
                    href="/app/campaigns/new"
                    className="mt-3 inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-medium text-primary-foreground"
                  >
                    Создать рассылку
                  </Link>
                </>
              ) : (
                "Ничего не найдено."
              )}
            </li>
          )}
          {visible.map((t) => {
            const key = threadKey(t.channel!, t.counterpart!);
            const unread = (t.unread_count ?? 0) > 0;
            const Icon = t.channel === "email" ? Mail : MessageCircle;
            return (
              <li key={key}>
                <Link
                  href={`/app/inbox?thread=${encodeURIComponent(key)}`}
                  aria-current={key === selectedKey ? "page" : undefined}
                  className={cn(
                    "flex min-h-16 gap-3 border-b px-4 py-3 transition-colors hover:bg-muted/50",
                    key === selectedKey && "bg-muted",
                  )}
                >
                  <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-label={channelLabel(t.channel)} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className={cn("truncate text-sm", unread ? "font-semibold" : "font-medium")}>{threadTitle(t)}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{now ? formatTime(t.last_at, now) : ""}</span>
                    </span>
                    <span className="mt-0.5 flex items-center justify-between gap-2">
                      <span className={cn("line-clamp-2 break-words text-sm", unread ? "font-semibold" : "text-muted-foreground")}>
                        {t.last_direction === "out" && "Вы: "}
                        {t.last_body}
                      </span>
                      {unread && (
                        <span className="min-w-5 shrink-0 rounded-full bg-primary px-1.5 py-0.5 text-center text-xs font-semibold leading-none text-primary-foreground">
                          {t.unread_count}
                          <span className="sr-only"> непрочитанных</span>
                        </span>
                      )}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-label="Переписка" className={cn("min-w-0 flex-1 flex-col md:flex", selected ? "flex" : "hidden")}>
        {selected ? (
          <ThreadView
            key={threadKey(selected.channel, selected.counterpart)}
            ownerId={ownerId}
            selected={selected}
            thread={selectedThread}
          />
        ) : (
          <p className="m-auto p-4 text-sm text-muted-foreground">Выберите переписку слева</p>
        )}
      </section>
    </div>
  );
}
