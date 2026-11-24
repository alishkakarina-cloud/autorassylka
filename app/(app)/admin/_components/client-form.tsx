"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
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
import { clientSchema } from "@/lib/validation/client";
import { createClient, updateClient } from "../actions";

export type ClientFormValues = {
  email: string;
  full_name: string;
  tariff_name: string;
  max_leads_month: number;
  max_messages_day: number;
  max_wa_accounts: number;
  max_email_accounts: number;
  access_until: string | null; // ГГГГ-ММ-ДД
};

type Props =
  | { mode: "create"; initial: ClientFormValues }
  | { mode: "edit"; clientId: string; initial: ClientFormValues };

const NUMBER_FIELDS = [
  ["max_leads_month", "Лидов в месяц"],
  ["max_messages_day", "Сообщений в день"],
  ["max_wa_accounts", "Аккаунтов WhatsApp"],
  ["max_email_accounts", "Почтовых ящиков"],
] as const;

export function ClientForm(props: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState<string | null>(null);
  const isCreate = props.mode === "create";

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const f = new FormData(e.currentTarget);
    const until = String(f.get("access_until") ?? "");
    const input = {
      email: isCreate ? String(f.get("email") ?? "") : props.initial.email,
      full_name: String(f.get("full_name") ?? ""),
      tariff_name: String(f.get("tariff_name") ?? ""),
      max_leads_month: Number(f.get("max_leads_month")),
      max_messages_day: Number(f.get("max_messages_day")),
      max_wa_accounts: Number(f.get("max_wa_accounts")),
      max_email_accounts: Number(f.get("max_email_accounts")),
      access_until: until || null,
    };
    if (!clientSchema.safeParse(input).success) {
      setError("Проверьте поля: email, имя, тариф и лимиты заполнены корректно");
      return;
    }
    startTransition(async () => {
      if (props.mode === "create") {
        const res = await createClient(input);
        if (res.ok) setPassword(res.tempPassword);
        else setError(res.error);
      } else {
        const res = await updateClient(props.clientId, input);
        if (res.ok) {
          toast.success("Сохранено");
          router.refresh();
        } else setError(res.error);
      }
    });
  }

  async function copy() {
    if (!password) return;
    try {
      await navigator.clipboard.writeText(password);
      toast.success("Пароль скопирован");
    } catch {
      toast.error("Не удалось скопировать, выделите пароль вручную");
    }
  }

  const v = props.initial;
  return (
    <>
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            name="email"
            type="email"
            defaultValue={v.email}
            disabled={!isCreate}
            required
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="full_name">Имя</Label>
          <Input id="full_name" name="full_name" defaultValue={v.full_name} maxLength={100} required />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="tariff_name">Тариф</Label>
          <Input id="tariff_name" name="tariff_name" defaultValue={v.tariff_name} maxLength={50} required />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {NUMBER_FIELDS.map(([name, label]) => (
            <div key={name} className="flex flex-col gap-2">
              <Label htmlFor={name}>{label}</Label>
              <Input id={name} name={name} type="number" min={0} step={1} defaultValue={v[name]} required />
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="access_until">Доступ до (пусто — без ограничения)</Label>
          <Input id="access_until" name="access_until" type="date" defaultValue={v.access_until ?? ""} />
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" disabled={pending}>
          {pending ? "Сохраняем..." : isCreate ? "Создать клиента" : "Сохранить"}
        </Button>
      </form>

      <Dialog
        open={password !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPassword(null);
            router.push("/admin");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Клиент создан</DialogTitle>
            <DialogDescription>
              Временный пароль показывается один раз. Скопируйте и передайте клиенту.
            </DialogDescription>
          </DialogHeader>
          <code className="rounded-md bg-muted px-3 py-2 text-center font-mono text-lg select-all">
            {password}
          </code>
          <DialogFooter>
            <Button type="button" onClick={copy}>
              Скопировать
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
