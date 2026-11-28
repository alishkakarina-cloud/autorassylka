"use client";

import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  CHANNEL_LABELS,
  campaignStatusLabel,
  describeDays,
  isLive,
  timezoneFor,
  type CampaignRow,
} from "@/lib/campaign";
import { COUNTRY_LABELS, describeFilters } from "@/lib/search";
import { cancelCampaign, pauseCampaign, resumeCampaign } from "../actions";

const POLL_MS = 10000;

const fmtDate = (s: string | null) =>
  s
    ? new Date(s).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" })
    : "";

const COUNTERS = [
  ["pending", "В очереди"],
  ["sent", "Отправлено"],
  ["failed", "Ошибки"],
  ["skipped", "Пропущено"],
] as const;

export function CampaignStatus({
  row,
  headline,
  counts,
  extra,
  warnings,
  remainingToday,
  searchNames,
}: {
  row: CampaignRow;
  headline: string;
  counts: Record<"pending" | "sent" | "failed" | "skipped", number>;
  extra: { delivered: number; read: number; replied: number; unsubscribed: number } | null;
  warnings: string[];
  remainingToday: number | null;
  searchNames: string[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  // пока кампания идёт, раз в 10 секунд просим сервер прислать свежие данные
  useEffect(() => {
    if (!isLive(row.status)) return;
    const t = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(t);
  }, [row.status, router]);

  const act = (fn: (id: string) => Promise<{ ok: boolean; error?: string }>, okText: string) =>
    startTransition(async () => {
      const res = await fn(row.id);
      if (!res.ok) toast.error(res.error ?? "Не удалось выполнить действие");
      else toast.success(okText);
      router.refresh();
    });

  const filters = describeFilters(row.lead_filters);
  if ((row.lead_filters as { notContacted?: boolean } | null)?.notContacted) filters.push("только тем, кому ещё не писали");
  const canCancel = ["scheduled", "running", "paused"].includes(row.status);
  const done = counts.sent + counts.failed + counts.skipped;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-medium">{row.name}</h2>
        <Badge variant={row.status === "done" ? "default" : row.status === "cancelled" ? "secondary" : "outline"}>
          {campaignStatusLabel(row.status)}
        </Badge>
      </div>

      <p className="rounded-xl bg-muted/60 p-4 text-base font-medium" role="status">
        {headline}
      </p>

      {warnings.length > 0 && (
        <ul className="space-y-2" aria-label="Предупреждения">
          {warnings.map((w) => (
            <li key={w} className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
              {w}
            </li>
          ))}
        </ul>
      )}

      {remainingToday !== null && (
        <p className="text-sm text-muted-foreground">Сегодня можно отправить ещё {remainingToday}</p>
      )}

      <div>
        <p className="mb-1 text-sm">
          Обработано {done} из {row.total}
        </p>
        <div
          className="h-2 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-label="Прогресс рассылки"
          aria-valuemin={0}
          aria-valuemax={row.total}
          aria-valuenow={Math.min(done, row.total)}
        >
          <div className="h-full bg-primary transition-all" style={{ width: `${Math.min(100, (done / Math.max(1, row.total)) * 100)}%` }} />
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {COUNTERS.map(([k, label]) => (
          <div key={k} className="rounded-lg border p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-xl font-semibold">{counts[k]}</dd>
          </div>
        ))}
      </dl>

      {extra && (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {(
            [
              ["Доставлено (WA)", extra.delivered],
              ["Прочитано (WA)", extra.read],
              ["Ответы", extra.replied],
              ["Отписки", extra.unsubscribed],
            ] as const
          ).map(([label, v]) => (
            <div key={label} className="rounded-lg border p-3">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="text-xl font-semibold">{v}</dd>
            </div>
          ))}
        </dl>
      )}

      {row.note && <p className="text-sm text-muted-foreground">{row.note}</p>}

      <div className="flex flex-wrap gap-2">
        {row.status === "running" && (
          <Button variant="outline" onClick={() => act(pauseCampaign, "Рассылка на паузе")} disabled={pending}>
            Пауза
          </Button>
        )}
        {row.status === "paused" && (
          <Button onClick={() => act(resumeCampaign, "Рассылка продолжена")} disabled={pending}>
            Продолжить
          </Button>
        )}
        {canCancel && (
          <Button
            variant="outline"
            onClick={() => {
              if (window.confirm("Остановить рассылку? Неотправленные сообщения будут пропущены.")) {
                act(cancelCampaign, "Рассылка остановлена");
              }
            }}
            disabled={pending}
          >
            Остановить
          </Button>
        )}
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-muted-foreground">Канал</dt>
        <dd>{CHANNEL_LABELS[row.channel] ?? row.channel}</dd>
        <dt className="text-muted-foreground">Кому</dt>
        <dd>{searchNames.length ? searchNames.join("; ") : "все ваши клиенты"}</dd>
        <dt className="text-muted-foreground">Фильтры</dt>
        <dd>{filters.length ? filters.join("; ") : "без фильтров"}</dd>
        {row.wa_template && (
          <>
            <dt className="text-muted-foreground">Текст WhatsApp</dt>
            <dd className="whitespace-pre-wrap">{row.wa_template}</dd>
          </>
        )}
        {row.email_subject && (
          <>
            <dt className="text-muted-foreground">Тема письма</dt>
            <dd>{row.email_subject}</dd>
          </>
        )}
        {row.email_template && (
          <>
            <dt className="text-muted-foreground">Текст письма</dt>
            <dd className="whitespace-pre-wrap">{row.email_template}</dd>
          </>
        )}
        <dt className="text-muted-foreground">Когда</dt>
        <dd>
          {describeDays(row.days)}, {row.hour_from}:00–{row.hour_to}:00 · {COUNTRY_LABELS[row.country] ?? row.country} (
          {timezoneFor(row.country)})
        </dd>
        <dt className="text-muted-foreground">Старт</dt>
        <dd>{row.start_at ? fmtDate(row.start_at) : "сразу после запуска"}</dd>
        <dt className="text-muted-foreground">Паузы</dt>
        <dd>
          {row.channel !== "email" && (
            <>
              WhatsApp {row.wa_delay_min}–{row.wa_delay_max} с.{" "}
            </>
          )}
          {row.channel !== "whatsapp" && (
            <>
              Email {row.email_delay_min}–{row.email_delay_max} с.
            </>
          )}
        </dd>
        <dt className="text-muted-foreground">Создана</dt>
        <dd>{fmtDate(row.created_at)}</dd>
        {row.started_at && (
          <>
            <dt className="text-muted-foreground">Начата</dt>
            <dd>{fmtDate(row.started_at)}</dd>
          </>
        )}
        {row.finished_at && (
          <>
            <dt className="text-muted-foreground">Завершена</dt>
            <dd>{fmtDate(row.finished_at)}</dd>
          </>
        )}
      </dl>
    </div>
  );
}
