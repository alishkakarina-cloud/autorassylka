import Link from "next/link";
import { Suspense } from "react";
import { Check, Sparkles, ArrowRight } from "lucide-react";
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
        "card-soft flex items-center gap-3 p-3 sm:gap-4 sm:p-5",
        step.done && "opacity-75",
      )}
    >
      <div
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold sm:size-10 sm:text-base",
          step.done ? "bg-success text-white" : "bg-accent text-accent-foreground ring-1 ring-primary/30",
        )}
        aria-hidden="true"
      >
        {step.done ? <Check className="size-4 sm:size-5" /> : n}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold sm:text-base">
          {n}. {info.title}
          {step.done && <span className="sr-only"> — готово</span>}
        </p>
        <p className="line-clamp-2 text-xs text-muted-foreground sm:text-sm">
          {step.done ? "Готово" : step.locked ? info.lockedHint : info.hint}
        </p>
      </div>
      {!step.done &&
        (step.locked ? (
          <Button disabled className="h-11 shrink-0 px-3 text-sm sm:h-10 sm:px-4">
            {info.button}
          </Button>
        ) : (
          <Button asChild className="h-11 shrink-0 px-3 text-sm sm:h-10 sm:px-4">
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
    <section aria-labelledby="today" className="space-y-2 sm:space-y-3">
      <h2 id="today" className="text-base font-semibold sm:text-lg">
        Сегодня
      </h2>
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <div className="card-soft p-3 sm:p-5">
          <p className="text-2xl font-semibold tabular-nums sm:text-4xl">{sent}</p>
          <p className="text-xs leading-tight text-muted-foreground sm:text-sm">отправлено</p>
        </div>
        <Link
          href="/app/inbox"
          className="card-soft flex min-h-11 flex-col p-3 transition-all hover:-translate-y-0.5 hover:shadow-md sm:p-5"
        >
          <p className="text-2xl font-semibold tabular-nums sm:text-4xl">{unread}</p>
          <p className="text-xs leading-tight text-muted-foreground sm:text-sm">новых ответов</p>
        </Link>
        <Link
          href="/app/campaigns"
          className="card-soft flex min-h-11 flex-col p-3 transition-all hover:-translate-y-0.5 hover:shadow-md sm:p-5"
        >
          <p className="text-2xl font-semibold tabular-nums sm:text-4xl">{active}</p>
          <p className="text-xs leading-tight text-muted-foreground sm:text-sm">рассылок идёт</p>
        </Link>
      </div>
    </section>
  );

  const steps = (
    <section aria-labelledby="steps" className="space-y-2 sm:space-y-3">
      <div>
        <h2 id="steps" className="text-base font-semibold sm:text-lg">
          {state.allDone ? "Всё настроено" : "Три шага до первой рассылки"}
        </h2>
        {!state.allDone && <p className="text-sm text-muted-foreground">Сделано {state.doneCount} из 3</p>}
      </div>
      <ol className="space-y-2 sm:space-y-3">
        {state.steps.map((s, i) => (
          <StepCard key={s.id} n={i + 1} step={s} />
        ))}
      </ol>
    </section>
  );

  return state.allDone ? (
    <div className="space-y-5 sm:space-y-8">
      {today}
      <div className="flex flex-col gap-2 sm:flex-row sm:gap-3">
        <Button asChild size="lg" className="w-full sm:w-auto">
          <Link href="/app/campaigns/new">Создать рассылку</Link>
        </Button>
        <Button asChild size="lg" variant="outline" className="w-full sm:w-auto">
          <Link href="/app/searches/new">Найти ещё клиентов</Link>
        </Button>
      </div>
    </div>
  ) : (
    <div className="space-y-5 sm:space-y-8">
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
    <>
      <details className="rounded-xl border bg-card sm:hidden">
        <summary className="flex min-h-11 cursor-pointer items-center justify-between px-3 text-sm font-medium">
          <span>Ваш тариф: {p.tariff_name}</span>
          <span className="text-xs text-muted-foreground">подробнее</span>
        </summary>
        <dl className="divide-y border-t px-3 text-sm">
          {rows.slice(1).map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4 py-1.5">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="font-medium">{v}</dd>
            </div>
          ))}
        </dl>
      </details>
      <Card className="hidden max-w-md sm:block">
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
    </>
  );
}

export default function ClientHome() {
  return (
    <main className="mx-auto max-w-3xl space-y-5 p-4 sm:space-y-8 sm:p-8">
      <div>
        <h1 className="text-2xl font-semibold sm:text-3xl">Главная</h1>
        <p className="text-sm text-muted-foreground">Найдите клиентов, поймите, кто подходит, и напишите им в WhatsApp.</p>
      </div>
      <Link href="/app/leads" className="ai-glow group flex items-center gap-4 rounded-2xl p-4 transition-all hover:shadow-md sm:p-5">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-500 text-white shadow-sm">
          <Sparkles className="size-5" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold sm:text-base">ИИ-разбор компаний</span>
          <span className="block text-xs text-muted-foreground sm:text-sm">
            ИИ читает карточки, сайты и отзывы, ставит оценку от 0 до 10 и пишет, почему компания вам подходит.
          </span>
        </span>
        <ArrowRight className="size-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
      </Link>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Загрузка…</p>}>
        <Dashboard />
      </Suspense>
      <Suspense fallback={null}>
        <TariffCard />
      </Suspense>
    </main>
  );
}
