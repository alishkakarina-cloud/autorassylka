"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { setWaDailyLimit } from "../actions";

export function WaLimitForm({ id, label, limit }: { id: string; label: string; limit: number }) {
  const router = useRouter();
  const [value, setValue] = useState(String(limit));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const n = Number(value);
    startTransition(async () => {
      const res = await setWaDailyLimit(id, n);
      if (res.ok) {
        toast.success("Лимит сохранён");
        router.refresh();
      } else setError(res.error);
    });
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-1">
      <div className="flex items-end gap-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={`limit-${id}`} className="text-sm text-muted-foreground">
            Лимит в день: {label}
          </label>
          <Input
            id={`limit-${id}`}
            type="number"
            inputMode="numeric"
            min={1}
            max={200}
            step={1}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="w-28"
          />
        </div>
        <Button type="submit" variant="outline" disabled={pending}>
          Сохранить
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
