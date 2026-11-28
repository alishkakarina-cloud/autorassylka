"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { createBrowserClient } from "@/lib/supabase/browser";
import { qrImageSrc, waConnectHint, waSlotsLeft, waStatusLabel, type WaAccount } from "@/lib/wa";
import { EmptyState } from "../_components/empty-state";
import { removeWaAccount, requestWaConnect, retryWaConnect } from "./actions";

const LIST_POLL_MS = 5000;
const ROW_POLL_MS = 3000;

function badgeVariant(status: string): "default" | "secondary" | "destructive" | "outline" {
  if (status === "connected") return "default";
  if (status === "failed" || status === "banned") return "destructive";
  if (status === "disconnected") return "secondary";
  return "outline";
}

export function WaConnect({
  ownerId,
  initialRows,
  maxAccounts,
}: {
  ownerId: string;
  initialRows: WaAccount[];
  maxAccounts: number;
}) {
  const supabase = useMemo(() => createBrowserClient(), []);
  const [rows, setRows] = useState<WaAccount[]>(initialRows);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [activeId, setActiveIdState] = useState<string | null>(null);
  const activeRef = useRef<string | null>(null);
  const [pending, startTransition] = useTransition();

  const setActiveId = useCallback((id: string | null) => {
    activeRef.current = id;
    setActiveIdState(id);
  }, []);

  const reload = useCallback(async () => {
    const { data } = await supabase
      .from("wa_accounts")
      .select("*")
      .eq("owner_id", ownerId)
      .order("created_at", { ascending: true });
    if (!data) return;
    setRows(data);
    // Подключился номер из открытого диалога — закрываем диалог сами
    const done = data.find((r) => r.id === activeRef.current && r.status === "connected");
    if (done) {
      toast.success(done.phone ? `Номер +${done.phone} подключён` : "Номер подключён");
      setDialogOpen(false);
      setActiveId(null);
    }
  }, [supabase, ownerId, setActiveId]);

  // Список обновляем, пока есть номера «в процессе» или открыт диалог
  const busy = dialogOpen || rows.some((r) => r.delete_requested || r.status === "pending" || r.status === "creating" || r.status === "qr");
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(reload, dialogOpen ? ROW_POLL_MS : LIST_POLL_MS);
    return () => clearInterval(t);
  }, [busy, dialogOpen, reload]);

  const slots = waSlotsLeft(maxAccounts, rows);
  const active = rows.find((r) => r.id === activeId) ?? null;


  function openNew() {
    setActiveId(null);
    setDialogOpen(true);
  }

  function retry(id: string) {
    startTransition(async () => {
      const res = await retryWaConnect(id);
      if (!res.ok) return void toast.error(res.error);
      setActiveId(id);
      setDialogOpen(true);
      await reload();
    });
  }

  function remove(row: WaAccount) {
    const name = row.phone ? `+${row.phone}` : row.label || "этот номер";
    if (!window.confirm(`Удалить ${name}? Рассылки с него остановятся.`)) return;
    startTransition(async () => {
      const res = await removeWaAccount(row.id);
      if (!res.ok) return void toast.error(res.error);
      toast.success("Номер удаляется");
      await reload();
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {rows.length === 0 ? (
        <EmptyState
          title="WhatsApp не подключён"
          text="Нажмите «Подключить WhatsApp» и отсканируйте QR-код телефоном: WhatsApp → Связанные устройства → Привязать устройство."
        />
      ) : (
        <ul className="divide-y rounded-lg border">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 p-3">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{r.phone ? `+${r.phone}` : r.label || "Новый номер"}</p>
                {r.phone && r.label && <p className="truncate text-sm text-muted-foreground">{r.label}</p>}
                {r.last_error && !r.delete_requested && (
                  <p className="text-sm text-destructive">{r.last_error}</p>
                )}
              </div>
              <Badge variant={r.delete_requested ? "secondary" : badgeVariant(r.status)}>
                {r.delete_requested ? "Удаляется…" : waStatusLabel(r.status)}
              </Badge>
              {!r.delete_requested && (
                <div className="flex gap-2">
                  {(r.status === "pending" || r.status === "creating" || r.status === "qr") && (
                    <Button size="sm" variant="outline" onClick={() => (setActiveId(r.id), setDialogOpen(true))}>
                      Показать QR
                    </Button>
                  )}
                  {(r.status === "failed" || r.status === "disconnected") && (
                    <Button size="sm" variant="outline" disabled={pending} onClick={() => retry(r.id)}>
                      Попробовать снова
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" disabled={pending} onClick={() => remove(r)}>
                    Удалить
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-col items-start gap-1">
        <Button onClick={openNew} disabled={slots <= 0}>
          Подключить WhatsApp
        </Button>
        {slots <= 0 && (
          <p className="text-sm text-muted-foreground">Лимит номеров по тарифу: {maxAccounts}</p>
        )}
      </div>

      <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
        Холодные рассылки могут привести к блокировке номера. Используйте отдельный номер.
      </p>

      <Dialog
        open={dialogOpen}
        onOpenChange={(o) => {
          setDialogOpen(o);
          if (!o) setActiveId(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Подключение WhatsApp</DialogTitle>
            <DialogDescription>
              Откройте WhatsApp на телефоне → Связанные устройства → Привязать устройство и отсканируйте QR-код.
            </DialogDescription>
          </DialogHeader>
          {active ? (
            <ConnectProgress row={active} />
          ) : (
            <NewNumberForm
              onCreated={async (id) => {
                setActiveId(id);
                await reload();
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function NewNumberForm({ onCreated }: { onCreated: (id: string) => Promise<void> }) {
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await requestWaConnect(label);
      if (res.ok) await onCreated(res.id);
      else setError(res.error);
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <Label htmlFor="wa-label">Название (необязательно)</Label>
        <Input
          id="wa-label"
          value={label}
          maxLength={60}
          placeholder="Например: Рабочий номер 1"
          onChange={(e) => setLabel(e.target.value)}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type="submit" disabled={pending}>
          {pending ? "Подождите…" : "Получить QR-код"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function ConnectProgress({ row }: { row: WaAccount }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 5000);
    return () => clearInterval(t);
  }, []);

  const src = qrImageSrc(row.qr_base64);
  const hint = waConnectHint(row, now);

  if (row.status === "failed" || row.status === "banned" || row.status === "disconnected") {
    return (
      <p role="alert" className="text-sm text-destructive">
        {row.last_error || waStatusLabel(row.status)}. Закройте окно и нажмите «Попробовать снова».
      </p>
    );
  }

  return (
    <div className="flex flex-col items-center gap-3" aria-live="polite">
      {row.status === "qr" && src ? (
        // eslint-disable-next-line @next/next/no-img-element -- data:-URL QR-кода, оптимизация не нужна
        <img src={src} alt="QR-код для подключения WhatsApp" width={264} height={264} className="rounded-md border bg-white p-2" />
      ) : (
        <div className="flex size-66 items-center justify-center rounded-md border text-sm text-muted-foreground">
          Готовим QR-код…
        </div>
      )}
      {hint === "server-unavailable" ? (
        <p role="alert" className="text-sm text-destructive">
          Сервер подключения недоступен, попробуйте позже
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          {row.status === "qr" ? "QR-код обновляется автоматически. Окно закроется само после подключения." : "Это займёт до 40 секунд."}
        </p>
      )}
    </div>
  );
}
