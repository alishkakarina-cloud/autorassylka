"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addStopEntry, removeStopEntry } from "./actions";

export type StopRow = { id: string; value: string; kind: string | null; reason: string | null; created_at: string };

export function StopListManager({ rows }: { rows: StopRow[] }) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function add(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await addStopEntry(value);
      if (res.ok) {
        setValue("");
        toast.success("Добавлено в стоп-лист");
        router.refresh();
      } else setError(res.error);
    });
  }

  function remove(id: string) {
    setError(null);
    startTransition(async () => {
      const res = await removeStopEntry(id);
      if (res.ok) {
        toast.success("Удалено из стоп-листа");
        router.refresh();
      } else setError(res.error);
    });
  }

  return (
    <div className="space-y-6">
      <form onSubmit={add} className="flex flex-col gap-2 sm:flex-row">
        <label htmlFor="stop-value" className="sr-only">
          Телефон или email
        </label>
        <Input
          id="stop-value"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="+996 555 123 456 или name@example.com"
          maxLength={254}
          autoComplete="off"
        />
        <Button type="submit" disabled={pending || !value.trim()}>
          Добавить
        </Button>
      </form>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Стоп-лист пуст.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 p-3">
              <div className="min-w-0">
                <div className="truncate font-medium">{r.value}</div>
                <div className="text-sm text-muted-foreground">
                  {r.kind === "email" ? "Email" : "Телефон"}
                  {r.reason ? ` · ${r.reason}` : ""}
                </div>
              </div>
              <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => remove(r.id)}>
                Удалить
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
