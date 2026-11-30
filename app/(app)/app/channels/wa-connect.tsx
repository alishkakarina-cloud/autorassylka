"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { createBrowserClient } from "@/lib/supabase/browser";
import { qrImageSrc, waConnectView, waSlotsLeft, waStatusLabel, type WaAccount } from "@/lib/wa";
import { removeWaAccount, requestWaConnect, retryWaConnect } from "./actions";

const POLL_MS = 3000;

const STEPS = [
  "Откройте WhatsApp на телефоне",
  "Нажмите ⋮ (Android) или Настройки (iPhone) → Связанные устройства → Привязать устройство",
  "Наведите камеру на этот QR-код",
];

function Steps() {
  return (
    <div className="flex flex-col gap-4">
      <ol className="flex flex-col gap-4">
        {STEPS.map((text, i) => (
          <li key={i} className="flex items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-base font-semibold text-primary-foreground">
              {i + 1}
            </span>
            <p className="pt-1 text-base leading-snug">{text}</p>
          </li>
        ))}
      </ol>
      <p className="text-sm text-muted-foreground">Лучше использовать отдельный номер, не основной.</p>
    </div>
  );
}

export function WaConnect({
  ownerId,
  initialRows,
  maxAccounts,
  autoStart = false,
}: {
  ownerId: string;
  initialRows: WaAccount[];
  maxAccounts: number;
  autoStart?: boolean;
}) {
  const supabase = useMemo(() => createBrowserClient(), []);
  const [rows, setRows] = useState<WaAccount[]>(initialRows);
  const [now, setNow] = useState(() => new Date());
  const [pending, startTransition] = useTransition();
  const started = useRef(false);

  const reload = useCallback(async () => {
    const { data } = await supabase
      .from("wa_accounts")
      .select("*")
      .eq("owner_id", ownerId)
      .order("created_at", { ascending: true });
    if (data) setRows(data);
    setNow(new Date());
  }, [supabase, ownerId]);

  const busy = rows.some(
    (r) => r.delete_requested || r.status === "pending" || r.status === "creating" || r.status === "qr",
  );
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => void reload(), POLL_MS);
    return () => clearInterval(t);
  }, [busy, reload]);

  const view = waConnectView(rows, now);
  const shown = rows.filter((r) => r.status === "connected" || (r.delete_requested && r.phone));
  const hasConnected = rows.some((r) => r.status === "connected" && !r.delete_requested);
  const slots = waSlotsLeft(maxAccounts, rows);

  const start = useCallback(() => {
    startTransition(async () => {
      const res = await requestWaConnect("");
      if (!res.ok) toast.error(res.error);
      await reload();
    });
  }, [reload]);

  // /app/channels?connect=1 — запускаем подключение один раз, если ещё ничего нет
  useEffect(() => {
    if (!autoStart || started.current) return;
    started.current = true;
    if (waConnectView(initialRows, new Date()).kind === "none") start();
  }, [autoStart, initialRows, start]);

  function retry(id: string) {
    startTransition(async () => {
      const res = await retryWaConnect(id);
      if (!res.ok) toast.error(res.error);
      await reload();
    });
  }

  function remove(row: WaAccount) {
    const name = row.phone ? `+${row.phone}` : "этот номер";
    if (!window.confirm(`Отключить ${name}? Рассылки с него остановятся.`)) return;
    startTransition(async () => {
      const res = await removeWaAccount(row.id);
      if (!res.ok) return void toast.error(res.error);
      toast.success("Номер отключается");
      await reload();
    });
  }

  const connecting = view.kind !== "connected" && view.kind !== "none";
  const phone = view.row?.phone ? `+${view.row.phone}` : "";

  return (
    <div className="flex flex-col gap-4">
      {hasConnected && (
        <section
          className="flex flex-col gap-3 rounded-xl border border-emerald-600/40 bg-emerald-600/10 p-5 sm:p-6"
          aria-live="polite"
        >
          <p className="text-xl font-semibold text-emerald-700 dark:text-emerald-400">
            ✅ WhatsApp подключён{view.kind === "connected" && phone ? `: ${phone}` : ""}
          </p>
          <Button asChild size="lg" className="h-12 w-full text-base sm:w-auto">
            <Link href="/app/searches/new">Дальше: найти клиентов</Link>
          </Button>
        </section>
      )}

      {shown.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {shown.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 p-3">
              <p className="min-w-0 flex-1 truncate font-medium">{r.phone ? `+${r.phone}` : "Номер"}</p>
              <Badge variant={r.delete_requested ? "secondary" : "default"}>
                {r.delete_requested ? "Отключается…" : waStatusLabel(r.status)}
              </Badge>
              {!r.delete_requested && (
                <Button size="sm" variant="ghost" disabled={pending} onClick={() => remove(r)}>
                  Отключить
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {view.kind === "none" && !hasConnected && (
        <section className="flex flex-col items-center gap-4 rounded-xl border bg-card p-4 text-center sm:p-8">
          <h2 className="text-xl font-semibold sm:text-2xl">Подключите WhatsApp за 1 минуту</h2>
          <p className="text-base text-muted-foreground">
            Рассылка пойдёт с вашего номера. Нужен только телефон с WhatsApp.
          </p>
          <Button
            size="lg"
            className="h-14 w-full text-lg sm:w-auto sm:px-8"
            disabled={pending || slots <= 0}
            onClick={start}
          >
            {pending && <Loader2 className="size-5 animate-spin" aria-hidden="true" />}
            Показать QR-код
          </Button>
          {slots <= 0 && <p className="text-sm text-muted-foreground">Лимит номеров по тарифу: {maxAccounts}</p>}
        </section>
      )}

      {hasConnected && !connecting && slots > 0 && (
        <div>
          <Button variant="outline" size="lg" disabled={pending} onClick={start}>
            Подключить ещё номер
          </Button>
        </div>
      )}

      {connecting && view.row && (
        <section className="rounded-xl border bg-card p-4 sm:p-6" aria-live="polite">
          {hasConnected && <h2 className="mb-4 text-lg font-semibold">Подключаем ещё один номер</h2>}
          <div className="grid gap-6 md:grid-cols-[auto_1fr] md:items-center">
            <div className="mx-auto flex w-full max-w-[280px] flex-col items-center gap-3">
              <QrArea kind={view.kind} row={view.row} pending={pending} onRetry={() => retry(view.row!.id)} />
            </div>
            <Steps />
          </div>
        </section>
      )}
    </div>
  );
}

function QrArea({
  kind,
  row,
  pending,
  onRetry,
}: {
  kind: string;
  row: WaAccount;
  pending: boolean;
  onRetry: () => void;
}) {
  const retryBtn = (
    <Button size="lg" className="h-12 w-full text-base" disabled={pending} onClick={onRetry}>
      {pending && <Loader2 className="size-5 animate-spin" aria-hidden="true" />}
      Показать новый QR-код
    </Button>
  );

  if (kind === "qr") {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- data:-URL QR-кода, оптимизация не нужна
      <img
        src={qrImageSrc(row.qr_base64) ?? ""}
        alt="QR-код для подключения WhatsApp"
        width={280}
        height={280}
        className="size-[280px] rounded-lg border bg-white p-2"
      />
    );
  }
  if (kind === "pending") {
    return (
      <div className="flex size-[280px] flex-col items-center justify-center gap-4 rounded-lg border p-4 text-center">
        <Loader2 className="size-10 animate-spin text-muted-foreground" aria-hidden="true" />
        <p className="text-base text-muted-foreground">Готовим QR-код, это займёт до минуты…</p>
      </div>
    );
  }
  if (kind === "unavailable") {
    return (
      <>
        <p role="alert" className="text-base">
          Сервер подключения сейчас недоступен. Попробуйте через несколько минут.
        </p>
        {retryBtn}
      </>
    );
  }
  if (kind === "expired") {
    return (
      <>
        <p className="text-base">QR-код устарел.</p>
        {retryBtn}
      </>
    );
  }
  if (kind === "banned") {
    return (
      <p role="alert" className="text-base text-destructive">
        Этот номер заблокирован WhatsApp. Подключите другой номер.
      </p>
    );
  }
  return (
    <>
      <p role="alert" className="text-base text-destructive">
        {row.last_error || "Не получилось подключиться."}
      </p>
      {retryBtn}
    </>
  );
}
