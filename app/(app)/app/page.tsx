import Link from "next/link";
import { Suspense } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireAccess } from "@/lib/access";
import { usageDay } from "@/lib/campaign";
import { unreadThreadsCount } from "@/lib/inbox";
import { onboardingState, type OnboardingStep } from "@/lib/onboarding";
import { createServerClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

const STEP_INFO: Record<
  OnboardingStep["id"],
  { title: string; hint: string; lockedHint: string; button: string; href: string }
> = {
  whatsapp: {
    title: "Подключите WhatsApp",
    hint: "Отсканируйте QR-код телефоном — как в WhatsApp Web.",
    lockedHint: "",
    button: "Подключить",
    href: "/app/channels?connect=1",
  },
  leads: {
    title: "Найдите, кому писать",
    hint: "Напишите, кого ищете и в каком городе — мы соберём компании с телефонами.",
    lockedHint: "",
    button: "Найти клиентов",
    href: "/app/searches/new",
  },
  campaign: {
    title: "Запустите рассылку",
    hint: "Выберите клиентов, напишите сообщение — дальше всё пойдёт само.",
    lockedHint: "Сначала сделайте шаги 1 и 2.",
    button: "Создать рассылку",
    href: "/app/campaigns/new",
  },
};

function StepCard({ n, step }: { n: number; step: OnboardingStep }) {
  const info = STEP_INFO[step.id];
  return (
    <li
      className={cn(
        "flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:gap-4 sm:p-5",
        step.done && "bg-muted/40",
      )}
    >
      <div
        className={cn(
          "flex size-10 shrink-0 items-center justify-center rounded-full text-base font-semibold",
          step.done ? "bg-emerald-600 text-white" : "border-2 border-primary text-primary",
        )}
        aria-hidden="true"
      >
        {step.done ? <Check className="size-5" /> : n}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-base font-semibold">
          {n}. {info.title}
          {step.done && <span className="sr-only"> — готово</span>}
        </p>
        <p className="text-sm text-muted-foreground">
          {step.done ? "Готово" : step.locked ? info.lockedHint : info.hint}
        </p>
      </div>
      {!step.done &&
        (step.locked ? (
          <Button size="lg" disabled className="w-full sm:w-auto">
            {info.button}
          </Button>
        ) : (
          <Button asChild size="lg" className="w-full sm:w-auto">
            <Link href={info.href}>{info.button}</Link>
          </Button>
        ))}
    </li>
  );
}

async function Dashboard() {
  const me = await requireAccess();
  const supabase = await createServerClient();
  const [wa, leads, campaigns, sentToday, threads] = await Promise.all([
    supabase
      .from("wa_accounts")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", me.id)
      .eq("status", "connected"),
    supabase.from("my_leads").select("lead_id", { count: "exact", head: true }).eq("owner_id", me.id),
    supabase.from("campaigns").select("status").eq("owner_id", me.id).limit(500),
    supabase.rpc("messages_sent_today", { p_owner: me.id, p_day: usageDay(new Date()) }),
    supabase.from("inbox_threads").select("unread_count").eq("owner_id", me.id).gt("unread_count", 0).limit(1000),
  ]);
  const camp = campaigns.data ?? [];
  const state = onboardingState({
    waConnected: (wa.count ?? 0) > 0,
    leadsCount: leads.count ?? 0,
    launchedCampaigns: camp.filter((c) => c.status !== "draft").length,
  });
  const active = camp.filter((c) => c.status === "running" || c.status === "scheduled").length;
  const unread = unreadThreadsCount(threads.data ?? []);
  const sent = typeof sentToday.data === "number" ? sentToday.data : 0;

  const today = (
    <section aria-labelledby="today" className="space-y-3">
      <h2 id="today" className="text-lg font-semibold">
        Сегодня
      </h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border bg-card p-4">
          <p className="text-3xl font-semibold">{sent}</p>
          <p className="text-sm text-muted-foreground">сообщений отправлено</p>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <p className="text-3xl font-semibold">{unread}</p>
          <p className="mb-3 text-sm text-muted-foreground">новых ответов</p>
          <Button asChild variant="outline" className="w-full">
            <Link href="/app/inbox">Посмотреть ответы</Link>
          </Button>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <p className="text-3xl font-semibold">{active}</p>
          <p className="mb-3 text-sm text-muted-foreground">рассылок идёт сейчас</p>
          <Button asChild variant="outline" className="w-full">
            <Link href="/app/campaigns">Мои рассылки</Link>
          </Button>
        </div>
      </div>
    </section>
  );

  const steps = (
    <section aria-labelledby="steps" className="space-y-3">
      <div>
        <h2 id="steps" className="text-lg font-semibold">
          {state.allDone ? "Всё настроено" : "Три шага до первой рассылки"}
        </h2>
        {!state.allDone && <p className="text-sm text-muted-foreground">Сделано {state.doneCount} из 3</p>}
      </div>
      <ol className="space-y-3">
        {state.steps.map((s, i) => (
          <StepCard key={s.id} n={i + 1} step={s} />
        ))}
      </ol>
    </section>
  );

  return state.allDone ? (
    <div className="space-y-8">
      {today}
      <div className="flex flex-col gap-3 sm:flex-row">
        <Button asChild size="lg">
          <Link href="/app/campaigns/new">Создать рассылку</Link>
        </Button>
        <Button asChild size="lg" variant="outline">
          <Link href="/app/searches/new">Найти ещё клиентов</Link>
        </Button>
      </div>
    </div>
  ) : (
    <div className="space-y-8">
      {steps}
      {today}
    </div>
  );
}

async function TariffCard() {
  const p = await requireAccess();
  const until = p.access_until
    ? new Date(p.access_until).toLocaleDateString("ru-RU", { timeZone: "UTC" })
    : "без ограничения";
  const rows: [string, string | number][] = [
    ["Тариф", p.tariff_name],
    ["Клиентов в месяц", p.max_leads_month],
    ["Сообщений в день", p.max_messages_day],
    ["Номеров WhatsApp", p.max_wa_accounts],
    ["Доступ до", until],
  ];
  return (
    <Card className="max-w-md">
      <CardHeader>
        <CardTitle className="text-base">Ваш тариф</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="divide-y text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4 py-1.5">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="font-medium">{v}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

export default function ClientHome() {
  return (
    <main className="mx-auto max-w-3xl space-y-8 p-4 sm:p-8">
      <h1 className="text-2xl font-semibold">Главная</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Загрузка…</p>}>
        <Dashboard />
      </Suspense>
      <Suspense fallback={null}>
        <TariffCard />
      </Suspense>
    </main>
  );
}
