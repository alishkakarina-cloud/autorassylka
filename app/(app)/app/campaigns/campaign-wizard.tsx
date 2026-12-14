"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { autoCampaignName } from "@/lib/campaign-text";
import { describeDays, timezoneFor, type CampaignRow } from "@/lib/campaign";
import { daysPhrase, estimateDays } from "@/lib/estimate";
import { previewVariants, validateTemplate } from "@/lib/template";
import { DELAY_DEFAULTS, TEMPLATE_MAX } from "@/lib/validation/campaign";
import { COUNTRIES } from "@/lib/validation/search";
import { describeSchedule, friendlyTemplateError, hasPlaceholders, insertAt, TEMPLATES } from "@/lib/wizard";
import { cn } from "@/lib/utils";
import { countRecipients, draftCampaignText, launchCampaign, saveCampaign } from "./actions";

export type SearchOption = {
  id: string;
  niche: string;
  city: string;
  status: string;
  added_count: number;
  /** Компании этого поиска изучает ИИ. */
  ai_research: boolean;
  /** Что клиент предлагает компаниям этого поиска (для ИИ-текста). */
  offer?: string | null;
  /** Сколько из найденных компаний с WhatsApp. */
  wa_count: number;
};
export type WaNumber = { phone: string | null; limitToday: number | null };

const STEPS = ["Кому пишем", "Текст сообщения", "Проверка", "Запуск"] as const;

const textareaCls =
  "min-h-44 w-full rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

const DAYS = [
  [1, "Пн"],
  [2, "Вт"],
  [3, "Ср"],
  [4, "Чт"],
  [5, "Пт"],
  [6, "Сб"],
  [7, "Вс"],
] as const;

type Filters = Record<string, unknown>;

function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function Progress({ step }: { step: number }) {
  return (
    <nav aria-label="Шаги" className="mb-4 sm:mb-6">
      <p className="mb-1.5 text-xs text-muted-foreground sm:mb-2 sm:text-sm">
        Шаг {step + 1} из {STEPS.length}
      </p>
      <ol className="grid grid-cols-4 gap-2">
        {STEPS.map((t, i) => (
          <li key={t} aria-current={i === step ? "step" : undefined}>
            <div className={cn("h-1.5 rounded-full", i <= step ? "bg-primary" : "bg-muted")} />
            <p
              className={cn(
                "mt-1.5 hidden text-xs sm:flex sm:items-center sm:gap-1",
                i === step ? "font-semibold" : "text-muted-foreground",
              )}
            >
              {i < step && <Check className="size-3" aria-hidden="true" />}
              {t}
            </p>
          </li>
        ))}
      </ol>
      <h2 className="mt-3 text-lg font-semibold sm:hidden">{STEPS[step]}</h2>
    </nav>
  );
}

export function CampaignWizard({
  searches,
  numbers,
  tariffCap,
  initial,
  presetSearchId,
}: {
  searches: SearchOption[];
  numbers: WaNumber[];
  tariffCap: number;
  initial?: CampaignRow;
  /** Открыто кнопкой «Написать лучшим»: выбрать этот поиск и порог оценки. */
  presetSearchId?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const f0 = (initial?.lead_filters ?? {}) as Filters;
  const { notContacted: _nc, minAiScore: _ms, ...baseFilters } = f0;
  void _nc;
  void _ms;

  const [step, setStep] = useState(0);
  const [now] = useState(() => new Date());

  // Шаг 1
  const preset = !initial && presetSearchId ? searches.find((x) => x.id === presetSearchId) : undefined;
  const [searchIds, setSearchIds] = useState<string[]>(initial?.search_ids ?? (preset ? [preset.id] : searches[0] ? [searches[0].id] : []));
  const [pickAll, setPickAll] = useState(initial ? initial.search_ids.length === 0 : searches.length === 0);
  const [notContacted, setNotContacted] = useState(initial ? f0.notContacted === true : true);
  // Пока клиент сам не трогал галочку — она следует за выбранными поисками (ПТО → включена).
  const [aiManual, setAiManual] = useState<boolean | null>(initial ? typeof f0.minAiScore === "number" : preset ? true : null);
  const [aiMin, setAiMin] = useState(typeof f0.minAiScore === "number" ? f0.minAiScore : preset?.offer ? 8 : 6);
  const [counts, setCounts] = useState<{ wa: number; stopped: number } | null>(null);
  const [counting, setCounting] = useState(false);

  // Шаг 2
  const [text, setText] = useState(initial?.wa_template ?? "");
  const [variants, setVariants] = useState<string[]>([]);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  // Шаг 3
  const [name, setName] = useState(initial?.name ?? "");
  const [nameTouched, setNameTouched] = useState(!!initial?.name);
  const [country, setCountry] = useState(initial?.country ?? "KG");
  const [days, setDays] = useState<number[]>(initial?.days ?? [1, 2, 3, 4, 5]);
  const [hourFrom, setHourFrom] = useState(String(initial?.hour_from ?? 10));
  const [hourTo, setHourTo] = useState(String(initial?.hour_to ?? 19));
  const [startMode, setStartMode] = useState<"now" | "later">(initial?.start_at ? "later" : "now");
  const [startAt, setStartAt] = useState(toLocalInput(initial?.start_at ?? null));
  const [waMin, setWaMin] = useState(String(initial?.wa_delay_min ?? DELAY_DEFAULTS.wa_delay_min));
  const [waMax, setWaMax] = useState(String(initial?.wa_delay_max ?? DELAY_DEFAULTS.wa_delay_max));

  const [error, setError] = useState<string | null>(null);

  const baseFiltersRef = useRef<Filters>(baseFilters);
  const filters = (): Filters => ({
    ...baseFilters,
    ...(notContacted ? { notContacted: true } : {}),
    ...(aiOnly ? { minAiScore: aiMin } : {}),
  });
  const effectiveIds = pickAll ? [] : searchIds;
  const idsKey = effectiveIds.join(",");
  const aiOnly =
    aiManual ?? searches.some((s) => s.ai_research && (effectiveIds.length === 0 || effectiveIds.includes(s.id)));

  // Пересчёт получателей при смене выбора
  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(async () => {
      setCounting(true);
      const res = await countRecipients({
        channel: "whatsapp",
        both_mode: "both",
        search_ids: idsKey ? idsKey.split(",") : [],
        lead_filters: {
          ...baseFiltersRef.current,
          ...(notContacted ? { notContacted: true } : {}),
          ...(aiOnly ? { minAiScore: aiMin } : {}),
        },
      });
      if (cancelled) return;
      setCounting(false);
      setCounts(res.ok ? { wa: res.wa, stopped: res.stopped } : null);
      if (!res.ok) toast.error(res.error);
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [idsKey, notContacted, aiOnly, aiMin]);

  const picked = searches.filter((s) => effectiveIds.includes(s.id));
  const first = picked[0];
  const autoName = autoCampaignName(first?.niche ?? "", first?.city ?? "", now);
  const shownName = nameTouched ? name : picked.length > 1 ? autoCampaignName("Разные ниши", "", now) : autoName;

  const check = text.trim() ? validateTemplate(text) : null;
  const tplError = check && !check.ok ? friendlyTemplateError(check.error) : null;
  const placeholders = hasPlaceholders(text);
  const textOk = text.trim().length > 0 && !tplError && !placeholders;
  const recipients = counts?.wa ?? 0;
  const connected = numbers.length > 0;

  const sample = {
    название: "Кофейня Уют",
    город: first?.city || "Бишкек",
    категория: first?.niche || "кофейня",
    зацепка: "Видел, что вы ведёте ЖК в трёх очередях.",
  };
  function refreshVariants(t: string) {
    if (!t.trim() || !validateTemplate(t).ok) return setVariants([]);
    try {
      setVariants(previewVariants(t, sample, 3));
    } catch {
      setVariants([]);
    }
  }
  function setTextAndPreview(t: string) {
    setText(t);
    refreshVariants(t);
  }
  const [drafting, setDrafting] = useState(false);
  async function aiDraft() {
    setDrafting(true);
    try {
      const r = await draftCampaignText(effectiveIds);
      if (r.ok) {
        setTextAndPreview(r.text);
        toast.success("ИИ написал текст. Прочитайте и поправьте под себя");
      } else toast.error(r.error);
    } finally {
      setDrafting(false);
    }
  }
  function insert(piece: string) {
    const a = areaRef.current;
    const r = insertAt(text, piece, a?.selectionStart ?? null, a?.selectionEnd ?? null);
    setTextAndPreview(r.text);
    requestAnimationFrame(() => {
      a?.focus();
      a?.setSelectionRange(r.cursor, r.cursor);
    });
  }

  const toggle = (id: string) => setSearchIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const toggleDay = (d: number) => setDays((s) => (s.includes(d) ? s.filter((x) => x !== d) : [...s, d]));

  const estimate = estimateDays(
    recipients,
    numbers.map((n) => ({ limitToday: n.limitToday })),
    tariffCap,
  );

  function payload() {
    let start: string | null = null;
    if (startMode === "later") {
      const d = new Date(startAt || "x");
      start = Number.isNaN(d.getTime()) ? "invalid" : d.toISOString();
    }
    return {
      name: shownName,
      channel: "whatsapp",
      both_mode: "both",
      search_ids: effectiveIds,
      lead_filters: filters(),
      wa_template: text,
      email_subject: null,
      email_template: null,
      country,
      days,
      hour_from: Number(hourFrom),
      hour_to: Number(hourTo),
      wa_delay_min: Number(waMin),
      wa_delay_max: Number(waMax),
      email_delay_min: DELAY_DEFAULTS.email_delay_min,
      email_delay_max: DELAY_DEFAULTS.email_delay_max,
      start_at: start,
    };
  }

  function save(thenLaunch: boolean) {
    setError(null);
    startTransition(async () => {
      const saved = await saveCampaign(payload(), initial?.id);
      if (!saved.ok) {
        setError(saved.error);
        toast.error(saved.error);
        return;
      }
      if (!thenLaunch) {
        toast.success("Черновик сохранён");
        router.push(`/app/campaigns/${saved.id}`);
        return;
      }
      const res = await launchCampaign(saved.id);
      if (!res.ok) {
        setError(res.error);
        toast.error(res.error);
        if (!initial) router.replace(`/app/campaigns/${saved.id}`);
        return;
      }
      toast.success("Рассылка запущена");
      router.push(`/app/campaigns/${saved.id}`);
    });
  }

  const canNext =
    step === 0 ? !counting && recipients > 0 && (pickAll || searchIds.length > 0) : step === 1 ? textOk : true;
  const nextHint =
    step === 0
      ? counting
        ? "Считаем…"
        : !pickAll && searchIds.length === 0
          ? "Отметьте, кому писать."
          : recipients === 0
            ? "Нет получателей — выберите другие списки или уберите галочку «Не писать тем, кому уже писали»."
            : ""
      : step === 1
        ? !text.trim()
          ? "Напишите сообщение или выберите готовый текст."
          : placeholders
            ? "Замените слова в [квадратных скобках] на свои."
            : (tplError ?? "")
        : "";

  const scheduleText = describeSchedule(days, Number(hourFrom), Number(hourTo), describeDays);

  return (
    <div>
      <Progress step={step} />

      {step === 0 && (
        <section className="space-y-3 sm:space-y-4" aria-labelledby="s1">
          <h2 id="s1" className="hidden text-xl font-semibold sm:block">
            Кому пишем
          </h2>
          {searches.length === 0 && (
            <p className="rounded-xl border border-dashed p-3 text-sm sm:p-4 text-muted-foreground">
              Вы ещё не искали клиентов.{" "}
              <Link href="/app/searches/new" className="font-medium text-foreground underline">
                Найти клиентов
              </Link>
            </p>
          )}
          <ul className="space-y-2">
            {searches.map((s) => {
              const on = !pickAll && searchIds.includes(s.id);
              return (
                <li key={s.id}>
                  <label
                    className={cn(
                      "flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border p-3 sm:p-4",
                      on ? "border-primary bg-primary/5" : "hover:bg-muted/50",
                    )}
                  >
                    <input
                      type="checkbox"
                      className="size-5 shrink-0"
                      checked={on}
                      onChange={() => {
                        setPickAll(false);
                        toggle(s.id);
                      }}
                    />
                    <span className="min-w-0">
                      <span className="block font-medium">
                        {s.niche} · {s.city}
                      </span>
                      <span className="block text-sm text-muted-foreground">{s.wa_count} компаний с WhatsApp</span>
                    </span>
                  </label>
                </li>
              );
            })}
            <li>
              <label
                className={cn(
                  "flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border p-3 sm:p-4",
                  pickAll ? "border-primary bg-primary/5" : "hover:bg-muted/50",
                )}
              >
                <input
                  type="checkbox"
                  className="size-5 shrink-0"
                  checked={pickAll}
                  onChange={(e) => {
                    setPickAll(e.target.checked);
                    if (e.target.checked) setSearchIds([]);
                  }}
                />
                <span className="font-medium">Все мои клиенты</span>
              </label>
            </li>
          </ul>

          <label className="flex min-h-11 items-center gap-3 text-base">
            <input
              type="checkbox"
              className="size-5"
              checked={notContacted}
              onChange={(e) => setNotContacted(e.target.checked)}
            />
            Не писать тем, кому уже писали
          </label>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex min-h-11 items-center gap-3 text-base">
              <input type="checkbox" className="size-5" checked={aiOnly} onChange={(e) => setAiManual(e.target.checked)} />
              Только подходящие по оценке ИИ
            </label>
            {aiOnly && (
              <label className="flex min-h-11 items-center gap-2 text-base">
                от
                <select
                  className="min-h-11 rounded-md border bg-background px-2"
                  value={aiMin}
                  onChange={(e) => setAiMin(Number(e.target.value))}
                  aria-label="Минимальная оценка ИИ"
                >
                  {[3, 4, 5, 6, 7, 8, 9].map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
                из 10
              </label>
            )}
          </div>
          {aiOnly && (
            <p className="text-sm text-muted-foreground">
              ИИ изучает каждую компанию и ставит оценку от 0 до 10: насколько ей подходит ваше предложение. Ещё не оценённые компании в рассылку не попадут.
            </p>
          )}

          <div className="rounded-xl bg-muted/60 p-3 sm:p-4" role="status" aria-live="polite">
            {counting ? (
              <p className="text-sm text-muted-foreground">Считаем получателей…</p>
            ) : counts ? (
              <>
                <p className="text-lg font-semibold">Получателей: {counts.wa}</p>
                {counts.stopped > 0 && (
                  <p className="text-sm text-muted-foreground">
                    Ещё {counts.stopped} в стоп-листе (просили не писать) — им сообщение не уйдёт.
                  </p>
                )}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">Не удалось посчитать. Попробуйте изменить выбор.</p>
            )}
          </div>
        </section>
      )}

      {step === 1 && (
        <section className="space-y-3 sm:space-y-4" aria-labelledby="s2">
          <h2 id="s2" className="hidden text-xl font-semibold sm:block">
            Текст сообщения
          </h2>
          <div className="space-y-2">
            {searches.some((x) => x.offer && (effectiveIds.length === 0 || effectiveIds.includes(x.id))) && (
              <div className="rounded-xl border bg-card p-3 sm:p-4">
                <p className="text-sm font-medium">Текст под ваше предложение</p>
                <p className="mb-2 text-sm text-muted-foreground">
                  ИИ напишет сообщение по тому, что вы предлагаете в поиске. К каждой компании добавится личная фраза.
                </p>
                <Button type="button" onClick={aiDraft} disabled={drafting}>
                  {drafting ? "ИИ пишет…" : text.trim() ? "Написать заново с ИИ" : "Написать текст с ИИ"}
                </Button>
              </div>
            )}
            <p className="text-sm font-medium">Готовые тексты — нажмите, чтобы вставить и поправить:</p>
            <div className="flex flex-wrap gap-1.5 sm:gap-2">
              {TEMPLATES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTextAndPreview(t.text)}
                  className="min-h-11 rounded-full border px-3 text-sm hover:bg-muted sm:px-4 focus-visible:outline-2 focus-visible:outline-offset-2"
                >
                  {t.title}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:gap-5 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="wa" className="text-base font-semibold">
                Ваше сообщение
              </Label>
              <textarea
                id="wa"
                ref={areaRef}
                className={textareaCls}
                value={text}
                onChange={(e) => setTextAndPreview(e.target.value)}
                maxLength={TEMPLATE_MAX}
                placeholder="{Здравствуйте|Добрый день}, {название}! …"
              />
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={() => insert("{название}")}>
                  + название компании
                </Button>
                <Button type="button" variant="outline" onClick={() => insert("{город}")}>
                  + город
                </Button>
                <Button type="button" variant="outline" onClick={() => insert("{зацепка}")}>
                  + личная фраза от ИИ
                </Button>
              </div>
              <p className="text-sm text-muted-foreground">
                В фигурных скобках через | — варианты: каждому выберется случайный, так сообщения не одинаковые.
                {" "}{"{зацепка}"} — первая фраза, которую ИИ пишет под конкретную компанию (если компания не изучена — пропускается).
              </p>
              {placeholders && (
                <p role="alert" className="text-sm text-destructive">
                  Замените слова в [квадратных скобках] на свои.
                </p>
              )}
              {tplError && (
                <p role="alert" className="text-sm text-destructive">
                  {tplError}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-base font-semibold">Как это увидят клиенты</p>
                {variants.length > 0 && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => refreshVariants(text)}>
                    Другие варианты
                  </Button>
                )}
              </div>
              {variants.length === 0 ? (
                <p className="rounded-xl border border-dashed p-3 text-sm sm:p-4 text-muted-foreground">
                  Здесь появятся 3 примера вашего сообщения.
                </p>
              ) : (
                <ul className="space-y-2">
                  {variants.map((v, i) => (
                    <li key={i} className="whitespace-pre-wrap rounded-2xl rounded-tl-sm bg-emerald-50 p-3 text-sm shadow-xs ring-1 ring-emerald-200">
                      {v}
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-muted-foreground">Пример на компании {sample.название}.</p>
            </div>
          </div>
        </section>
      )}

      {step === 2 && (
        <section className="space-y-4 sm:space-y-5" aria-labelledby="s3">
          <h2 id="s3" className="hidden text-xl font-semibold sm:block">
            Проверка
          </h2>
          <dl className="divide-y card-soft text-base">
            <div className="flex flex-col gap-0.5 p-3 sm:flex-row sm:p-4 sm:justify-between sm:gap-4">
              <dt className="text-muted-foreground">Получателей</dt>
              <dd className="font-semibold">{recipients}</dd>
            </div>
            <div className="flex flex-col gap-0.5 p-3 sm:flex-row sm:p-4 sm:justify-between sm:gap-4">
              <dt className="text-muted-foreground">С какого номера</dt>
              <dd className="font-semibold">
                {connected
                  ? numbers.map((n) => (n.phone ? `+${n.phone}` : "ваш номер")).join(", ")
                  : "WhatsApp не подключён"}
              </dd>
            </div>
            <div className="flex flex-col gap-0.5 p-3 sm:flex-row sm:p-4 sm:justify-between sm:gap-4">
              <dt className="text-muted-foreground">Когда пойдёт</dt>
              <dd className="font-semibold">{scheduleText}</dd>
            </div>
            <div className="flex flex-col gap-0.5 p-3 sm:flex-row sm:p-4 sm:justify-between sm:gap-4">
              <dt className="text-muted-foreground">Сколько займёт</dt>
              <dd className="font-semibold">{estimate > 0 ? daysPhrase(estimate) : "—"}</dd>
            </div>
          </dl>
          <p className="text-sm text-muted-foreground">
            Новый номер «прогревается»: сначала 20 сообщений в день, потом больше. Это защита от блокировки WhatsApp.
          </p>

          <div className="space-y-2">
            <Label htmlFor="name" className="text-base font-semibold">
              Название рассылки
            </Label>
            <Input
              id="name"
              value={shownName}
              onChange={(e) => {
                setName(e.target.value);
                setNameTouched(true);
              }}
              maxLength={100}
              className="text-base"
            />
            <p className="text-sm text-muted-foreground">Видите только вы — чтобы потом легко найти.</p>
          </div>

          <details className="rounded-lg border">
            <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-medium">Дополнительно</summary>
            <div className="space-y-4 border-t p-3 sm:space-y-5 sm:p-4">
              <div className="space-y-2">
                <Label htmlFor="country">Страна получателей</Label>
                <select
                  id="country"
                  className="h-11 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs md:h-9"
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                >
                  {COUNTRIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted-foreground">Время отправки считаем по поясу: {timezoneFor(country)}</p>
              </div>
              <fieldset className="space-y-2">
                <legend className="mb-1 text-sm font-medium">Дни недели</legend>
                <div className="flex flex-wrap gap-2">
                  {DAYS.map(([d, l]) => (
                    <label
                      key={d}
                      className={cn(
                        "flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-md border px-3 text-sm",
                        days.includes(d) ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted",
                      )}
                    >
                      <input type="checkbox" className="sr-only" checked={days.includes(d)} onChange={() => toggleDay(d)} />
                      {l}
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="hf">С какого часа</Label>
                  <Input id="hf" type="number" inputMode="numeric" min={0} max={23} value={hourFrom} onChange={(e) => setHourFrom(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="ht">До какого часа</Label>
                  <Input id="ht" type="number" inputMode="numeric" min={1} max={24} value={hourTo} onChange={(e) => setHourTo(e.target.value)} />
                </div>
              </div>
              <fieldset className="space-y-1">
                <legend className="mb-1 text-sm font-medium">Старт</legend>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="radio" name="start" className="size-5" checked={startMode === "now"} onChange={() => setStartMode("now")} />
                  Сразу после запуска
                </label>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="radio" name="start" className="size-5" checked={startMode === "later"} onChange={() => setStartMode("later")} />
                  В указанное время
                </label>
                {startMode === "later" && (
                  <Input
                    type="datetime-local"
                    aria-label="Дата и время старта"
                    value={startAt}
                    onChange={(e) => setStartAt(e.target.value)}
                    className="max-w-xs"
                  />
                )}
              </fieldset>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="wmin">Пауза между сообщениями: от, сек</Label>
                  <Input id="wmin" type="number" inputMode="numeric" min={DELAY_DEFAULTS.wa_delay_min} value={waMin} onChange={(e) => setWaMin(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="wmax">до, сек</Label>
                  <Input id="wmax" type="number" inputMode="numeric" min={DELAY_DEFAULTS.wa_delay_max} value={waMax} onChange={(e) => setWaMax(e.target.value)} />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                Паузы защищают номер от блокировки. Их можно только увеличить.
              </p>
            </div>
          </details>
        </section>
      )}

      {step === 3 && (
        <section className="space-y-4 text-center sm:space-y-5 sm:text-left" aria-labelledby="s4">
          <h2 id="s4" className="hidden text-xl font-semibold sm:block">
            Запуск
          </h2>
          <p className="text-base">
            Всё готово. Получателей: <strong>{recipients}</strong>, отправка {scheduleText}.
          </p>
          {!connected ? (
            <div className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
              <p className="text-base font-semibold">Сначала подключите WhatsApp</p>
              <p className="text-sm">Без номера нам не с чего отправлять сообщения. Это займёт минуту.</p>
              <Button asChild size="lg" className="w-full sm:w-auto">
                <Link href="/app/channels">Подключить WhatsApp</Link>
              </Button>
              <p className="text-sm text-muted-foreground">
                Черновик можно сохранить и вернуться к нему после подключения.
              </p>
            </div>
          ) : (
            <Button
              type="button"
              size="lg"
              className="h-12 w-full text-base sm:h-14 sm:w-auto sm:min-w-72 sm:text-lg"
              disabled={pending}
              onClick={() => save(true)}
            >
              {pending ? "Запускаем…" : "Запустить рассылку"}
            </Button>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div>
            <Button type="button" variant="ghost" disabled={pending} onClick={() => save(false)}>
              Сохранить черновик
            </Button>
          </div>
        </section>
      )}

      {nextHint && step < 2 && (
        <p className="mt-4 text-sm text-muted-foreground" role="status">
          {nextHint}
        </p>
      )}

      <div className="sticky bottom-0 -mx-4 mt-4 flex gap-2 border-t bg-background px-4 py-2 sm:mt-6 sm:gap-3 sm:py-3 sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:px-0">
        {step > 0 && (
          <Button type="button" variant="outline" size="lg" disabled={pending} onClick={() => setStep(step - 1)}>
            Назад
          </Button>
        )}
        {step < 3 && (
          <Button type="button" size="lg" className="flex-1 sm:flex-none sm:min-w-40" disabled={!canNext} onClick={() => setStep(step + 1)}>
            Дальше
          </Button>
        )}
      </div>
    </div>
  );
}
