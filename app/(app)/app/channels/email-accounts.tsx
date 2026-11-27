"use client";

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { createBrowserClient } from "@/lib/supabase/browser";
import { EMAIL_ACCOUNT_COLUMNS, deriveImapHost, emailStatusLabel, type EmailAccount } from "@/lib/email-accounts";
import { EMAIL_PRESETS, IMAP_PORTS, SMTP_PORTS } from "@/lib/validation/email-account";
import { addEmailAccount, removeEmailAccount, retryEmailVerify } from "./email-actions";

const POLL_MS = 4000;

function badgeVariant(status: string): "default" | "secondary" | "destructive" | "outline" {
  if (status === "ok") return "default";
  if (status === "error") return "destructive";
  if (status === "paused") return "secondary";
  return "outline";
}

export function EmailAccounts({
  ownerId,
  initialRows,
  maxAccounts,
}: {
  ownerId: string;
  initialRows: EmailAccount[];
  maxAccounts: number;
}) {
  const supabase = useMemo(() => createBrowserClient(), []);
  const [rows, setRows] = useState<EmailAccount[]>(initialRows);
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  const reload = useCallback(async () => {
    const { data } = await supabase
      .from("email_accounts")
      .select(EMAIL_ACCOUNT_COLUMNS)
      .eq("owner_id", ownerId)
      .order("created_at", { ascending: true });
    if (data) setRows(data as unknown as EmailAccount[]);
  }, [supabase, ownerId]);

  const verifying = rows.some((r) => r.status === "verifying");
  useEffect(() => {
    if (!verifying) return;
    const t = setInterval(reload, POLL_MS);
    return () => clearInterval(t);
  }, [verifying, reload]);

  const slots = maxAccounts - rows.length;

  function retry(id: string) {
    startTransition(async () => {
      const res = await retryEmailVerify(id);
      if (!res.ok) return void toast.error(res.error);
      await reload();
    });
  }

  function remove(row: EmailAccount) {
    if (!window.confirm(`Удалить ящик ${row.from_email}? Рассылки с него остановятся.`)) return;
    startTransition(async () => {
      const res = await removeEmailAccount(row.id);
      if (!res.ok) return void toast.error(res.error);
      toast.success("Ящик удалён");
      await reload();
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Пока нет подключённых ящиков.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 p-3">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{r.from_email}</p>
                <p className="truncate text-sm text-muted-foreground">
                  {r.label ? `${r.label} · ` : ""}
                  {r.smtp_host}:{r.smtp_port} · до {r.daily_limit} писем в день
                </p>
                {r.status === "error" && r.last_error && <p className="text-sm text-destructive">{r.last_error}</p>}
                {r.imap_enabled && !r.imap_host && !deriveImapHost(r.smtp_host) && (
                  <p className="text-sm text-muted-foreground">Входящие: сервер не указан</p>
                )}
                {r.imap_enabled && r.imap_status === "error" && r.imap_error && (
                  <p className="text-sm text-destructive">Не удаётся читать входящие: {r.imap_error}</p>
                )}
                {!r.imap_enabled && <p className="text-sm text-muted-foreground">Входящие не читаются</p>}
              </div>
              <Badge variant={badgeVariant(r.status)}>{emailStatusLabel(r.status)}</Badge>
              <div className="flex gap-2">
                {r.status === "error" && (
                  <Button size="sm" variant="outline" disabled={pending} onClick={() => retry(r.id)}>
                    Проверить снова
                  </Button>
                )}
                <Button size="sm" variant="ghost" disabled={pending} onClick={() => remove(r)}>
                  Удалить
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-col items-start gap-1">
        <Button onClick={() => setOpen(true)} disabled={slots <= 0}>
          Подключить почту
        </Button>
        {slots <= 0 && <p className="text-sm text-muted-foreground">Лимит ящиков по тарифу: {maxAccounts}</p>}
      </div>

      <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
        Используйте отдельный домен для рассылок — так основной не попадёт в спам.
      </p>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Подключение почты</DialogTitle>
            <DialogDescription>
              Для Gmail нужен «пароль приложения», а не обычный пароль от почты. После подключения мы отправим на ящик
              тестовое письмо.
            </DialogDescription>
          </DialogHeader>
          <EmailForm
            onCreated={async () => {
              setOpen(false);
              toast.success("Ящик добавлен, идёт проверка");
              await reload();
            }}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function EmailForm({ onCreated }: { onCreated: () => Promise<void> }) {
  const [preset, setPreset] = useState<string>("gmail");
  const [host, setHost] = useState<string>(EMAIL_PRESETS[0].host);
  const [port, setPort] = useState<number>(EMAIL_PRESETS[0].port);
  const [imapHost, setImapHost] = useState<string>(EMAIL_PRESETS[0].imapHost);
  const [imapPort, setImapPort] = useState<number>(993);
  const [imapEnabled, setImapEnabled] = useState(true);
  const [fromName, setFromName] = useState("");
  const [fromEmail, setFromEmail] = useState("");
  const [user, setUser] = useState("");
  const [userTouched, setUserTouched] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function pickPreset(id: string) {
    setPreset(id);
    const p = EMAIL_PRESETS.find((x) => x.id === id);
    if (p && p.id !== "other") {
      setHost(p.host);
      setPort(p.port);
      setImapHost(p.imapHost);
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await addEmailAccount({
        from_name: fromName,
        from_email: fromEmail,
        smtp_host: host,
        smtp_port: port,
        smtp_user: user || fromEmail,
        smtp_password: password,
        imap_host: imapHost,
        imap_port: imapPort,
        imap_enabled: imapEnabled,
      });
      if (res.ok) await onCreated();
      else setError(res.error);
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <Label htmlFor="em-preset">Почтовый сервис</Label>
        <select
          id="em-preset"
          value={preset}
          onChange={(e) => pickPreset(e.target.value)}
          className="h-9 rounded-md border bg-background px-3 text-sm"
        >
          {EMAIL_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </div>
      <div className="grid grid-cols-[1fr_6rem] gap-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="em-host">Сервер SMTP</Label>
          <Input id="em-host" value={host} required placeholder="smtp.example.com" onChange={(e) => setHost(e.target.value)} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="em-port">Порт</Label>
          <select
            id="em-port"
            value={port}
            onChange={(e) => setPort(Number(e.target.value))}
            className="h-9 rounded-md border bg-background px-2 text-sm"
          >
            {SMTP_PORTS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="em-name">Имя отправителя</Label>
        <Input
          id="em-name"
          value={fromName}
          required
          maxLength={100}
          placeholder="Алишер из Компании"
          onChange={(e) => setFromName(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="em-email">Адрес почты</Label>
        <Input
          id="em-email"
          type="email"
          value={fromEmail}
          required
          placeholder="name@example.com"
          onChange={(e) => {
            setFromEmail(e.target.value);
            if (!userTouched) setUser(e.target.value);
          }}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="em-user">Логин</Label>
        <Input
          id="em-user"
          value={user}
          required
          maxLength={200}
          onChange={(e) => {
            setUser(e.target.value);
            setUserTouched(true);
          }}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="em-pass">Пароль (или пароль приложения)</Label>
        <Input
          id="em-pass"
          type="password"
          autoComplete="new-password"
          value={password}
          required
          maxLength={200}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-2 rounded-md border p-3">
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={imapEnabled} onChange={(e) => setImapEnabled(e.target.checked)} />
          Читать входящие
        </label>
        <p className="text-xs text-muted-foreground">
          Ответы клиентов появятся в разделе «Входящие». Логин и пароль те же. Письма не помечаются прочитанными.
        </p>
        {imapEnabled && (
          <div className="grid grid-cols-[1fr_6rem] gap-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="em-imap-host">Сервер IMAP</Label>
              <Input
                id="em-imap-host"
                value={imapHost}
                placeholder="imap.example.com"
                onChange={(e) => setImapHost(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="em-imap-port">Порт</Label>
              <select
                id="em-imap-port"
                value={imapPort}
                onChange={(e) => setImapPort(Number(e.target.value))}
                className="h-9 rounded-md border bg-background px-2 text-sm"
              >
                {IMAP_PORTS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" disabled={pending}>
        {pending ? "Подождите…" : "Подключить"}
      </Button>
    </form>
  );
}
