"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EMAIL_ENABLED } from "@/lib/channels";
import { describeDays, timezoneFor, type CampaignRow } from "@/lib/campaign";
import { triToBool, type Tri, boolToTri } from "@/lib/search";
import { DELAY_DEFAULTS, SUBJECT_MAX, TEMPLATE_MAX } from "@/lib/validation/campaign";
import { COUNTRIES } from "@/lib/validation/search";
import { countRecipients, launchCampaign, previewTemplate, saveCampaign } from "./actions";

export type SearchOption = { id: string; niche: string; city: string; status: string; added_count: number };

const selectCls =
  "h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const textareaCls =
  "min-h-28 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

const RATINGS = ["3", "3.5", "4", "4.5"];
const TRI_FIELDS = [
  ["hasWebsite", "Сайт"],
  ["hasInstagram", "Instagram"],
] as const;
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

/** ISO → значение для <input type="datetime-local"> по времени браузера. */
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function Section({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4 rounded-lg border p-4">
      <h2 className="text-base font-semibold">
        {n}. {title}
      </h2>
      {children}
    </section>
  );
}

function Hint() {
  return (
    <p className="text-xs text-muted-foreground">
      Переменные: {"{название}"}, {"{город}"}, {"{категория}"}. Варианты: {"{Привет|Здравствуйте}"} — для каждого
      получателя выберется случайный. Так сообщения получаются разными.
    </p>
  );
}

export function CampaignForm({ searches, initial }: { searches: SearchOption[]; initial?: CampaignRow }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const f0 = (initial?.lead_filters ?? {}) as Filters;

  const [name, setName] = useState(initial?.name ?? "");
  const [searchIds, setSearchIds] = useState<string[]>(initial?.search_ids ?? []);
  const [ratingMin, setRatingMin] = useState(typeof f0.ratingMin === "number" ? String(f0.ratingMin) : "");
  const [reviewsMin, setReviewsMin] = useState(typeof f0.reviewsMin === "number" ? String(f0.reviewsMin) : "");
  const [tri, setTri] = useState<Record<string, Tri>>({
    hasWebsite: boolToTri(f0.hasWebsite as boolean | undefined),
    hasInstagram: boolToTri(f0.hasInstagram as boolean | undefined),
  });
  const [notContacted, setNotContacted] = useState(f0.notContacted === true);
  const [channel, setChannel] = useState(EMAIL_ENABLED ? (initial?.channel ?? "whatsapp") : "whatsapp");
  const [bothMode, setBothMode] = useState(initial?.both_mode ?? "both");
  const [waTemplate, setWaTemplate] = useState(initial?.wa_template ?? "");
  const [subject, setSubject] = useState(initial?.email_subject ?? "");
  const [emailTemplate, setEmailTemplate] = useState(initial?.email_template ?? "");
  const [country, setCountry] = useState(initial?.country ?? "KG");
  const [days, setDays] = useState<number[]>(initial?.days ?? [1, 2, 3, 4, 5]);
  const [hourFrom, setHourFrom] = useState(String(initial?.hour_from ?? 10));
  const [hourTo, setHourTo] = useState(String(initial?.hour_to ?? 19));
  const [startMode, setStartMode] = useState<"now" | "later">(initial?.start_at ? "later" : "now");
  const [startAt, setStartAt] = useState(toLocalInput(initial?.start_at ?? null));
  const [waMin, setWaMin] = useState(String(initial?.wa_delay_min ?? DELAY_DEFAULTS.wa_delay_min));
  const [waMax, setWaMax] = useState(String(initial?.wa_delay_max ?? DELAY_DEFAULTS.wa_delay_max));
  const [emMin, setEmMin] = useState(String(initial?.email_delay_min ?? DELAY_DEFAULTS.email_delay_min));
  const [emMax, setEmMax] = useState(String(initial?.email_delay_max ?? DELAY_DEFAULTS.email_delay_max));

  const [error, setError] = useState<string | null>(null);
  const [counts, setCounts] = useState<{ wa: number; email: number; stopped: number } | null>(null);
  const [previews, setPreviews] = useState<Record<string, { variants: string[]; note: string } | { error: string }>>({});

  const usesWa = channel === "whatsapp" || channel === "both";
  const usesEmail = EMAIL_ENABLED && (channel === "email" || channel === "both");

  function filters(): Filters {
    const out: Filters = {};
    if (ratingMin) out.ratingMin = Number(ratingMin);
    if (reviewsMin.trim() !== "") out.reviewsMin = Number(reviewsMin);
    for (const [k] of TRI_FIELDS) {
      const b = triToBool(tri[k] ?? "any");
      if (b !== undefined) out[k] = b;
    }
    if (notContacted) out.notContacted = true;
    return out;
  }

  function payload() {
    let start: string | null = null;
    if (startMode === "later") {
      const d = new Date(startAt || "x");
      start = Number.isNaN(d.getTime()) ? "invalid" : d.toISOString();
    }
    return {
      name,
      channel,
      both_mode: bothMode,
      search_ids: searchIds,
      lead_filters: filters(),
      wa_template: waTemplate,
      email_subject: subject,
      email_template: emailTemplate,
      country,
      days,
      hour_from: Number(hourFrom),
      hour_to: Number(hourTo),
      wa_delay_min: Number(waMin),
      wa_delay_max: Number(waMax),
      email_delay_min: Number(emMin),
      email_delay_max: Number(emMax),
      start_at: start,
    };
  }

  const toggleSearch = (id: string) =>
    setSearchIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const toggleDay = (d: number) => setDays((s) => (s.includes(d) ? s.filter((x) => x !== d) : [...s, d]));

  function onCount() {
    setError(null);
    startTransition(async () => {
      const res = await countRecipients({
        channel,
        both_mode: bothMode,
        search_ids: searchIds,
        lead_filters: filters(),
      });
      if (!res.ok) {
        setCounts(null);
        toast.error(res.error);
        return;
      }
      setCounts({ wa: res.wa, email: res.email, stopped: res.stopped });
    });
  }

  function onPreview(key: string, text: string) {
    startTransition(async () => {
      const res = await previewTemplate({ search_ids: searchIds, lead_filters: filters(), text });
      setPreviews((p) => ({
        ...p,
        [key]: res.ok
          ? {
              variants: res.variants,
              note: res.isExample
                ? "Лидов по выбору пока нет — пример на условной кофейне"
                : `Пример на лиде «${res.sample.название}»`,
            }
          : { error: res.error },
      }));
    });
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
        // черновик уже сохранён — дальше правим его по ссылке
        if (!initial) router.replace(`/app/campaigns/${saved.id}`);
        return;
      }
      toast.success("Кампания запущена");
      router.push(`/app/campaigns/${saved.id}`);
    });
  }

  function previewBox(k: string) {
    const p = previews[k];
    if (!p) return null;
    if ("error" in p) {
      return (
        <p role="alert" className="text-sm text-destructive">
          {p.error}
        </p>
      );
    }
    return (
      <div className="space-y-2 rounded-md bg-muted/50 p-3 text-sm">
        <p className="text-xs text-muted-foreground">{p.note}</p>
        {p.variants.map((v, i) => (
          <p key={i} className="whitespace-pre-wrap rounded border bg-background p-2">
            {v}
          </p>
        ))}
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save(true);
      }}
      className="space-y-6"
    >
      <div className="space-y-2">
        <Label htmlFor="name">Название кампании</Label>
        <Input
          id="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="например, Кофейни Бишкека, ноябрь"
          maxLength={100}
          required
        />
      </div>

      <Section n={1} title="Кому">
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">Из каких поисков взять лидов</legend>
          {searches.length === 0 ? (
            <p className="text-sm text-muted-foreground">Поисков пока нет — возьмём всех ваших лидов.</p>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">
                {searchIds.length === 0 ? "Не выбрано — берём всех ваших лидов." : `Выбрано поисков: ${searchIds.length}`}
              </p>
              <div className="max-h-48 space-y-1 overflow-y-auto">
                {searches.map((s) => (
                  <label key={s.id} className="flex min-h-6 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="size-4"
                      checked={searchIds.includes(s.id)}
                      onChange={() => toggleSearch(s.id)}
                    />
                    {s.niche} · {s.city}
                    <span className="text-muted-foreground">({s.added_count} лидов)</span>
                  </label>
                ))}
              </div>
            </>
          )}
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-4">
          <div className="space-y-2">
            <Label htmlFor="rmin">Рейтинг от</Label>
            <select id="rmin" className={selectCls} value={ratingMin} onChange={(e) => setRatingMin(e.target.value)}>
              <option value="">—</option>
              {RATINGS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="rev">Отзывов от</Label>
            <Input
              id="rev"
              type="number"
              inputMode="numeric"
              min={0}
              max={100000}
              value={reviewsMin}
              onChange={(e) => setReviewsMin(e.target.value)}
            />
          </div>
          {TRI_FIELDS.map(([k, label]) => (
            <div key={k} className="space-y-2">
              <Label htmlFor={k}>{label}</Label>
              <select
                id={k}
                className={selectCls}
                value={tri[k] ?? "any"}
                onChange={(e) => setTri((t) => ({ ...t, [k]: e.target.value as Tri }))}
              >
                <option value="any">Неважно</option>
                <option value="yes">Есть</option>
                <option value="no">Нет</option>
              </select>
            </div>
          ))}
        </div>
        <label className="flex min-h-6 items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4"
            checked={notContacted}
            onChange={(e) => setNotContacted(e.target.checked)}
          />
          Только тем, кому я ещё ничего не отправлял
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" onClick={onCount} disabled={pending}>
            Посчитать получателей
          </Button>
          {counts && (
            <p className="text-sm" role="status">
              {usesWa && <>WhatsApp: {counts.wa}. </>}
              {usesEmail && <>Email: {counts.email}. </>}
              {counts.stopped > 0 && <span className="text-muted-foreground">В стоп-листе: {counts.stopped}.</span>}
            </p>
          )}
        </div>
      </Section>

      {EMAIL_ENABLED && (
      <Section n={2} title="Канал">
        <div className="flex flex-wrap gap-4">
          {(
            [
              ["whatsapp", "WhatsApp"],
              ["email", "Email"],
              ["both", "WhatsApp и Email"],
            ] as const
          ).map(([v, l]) => (
            <label key={v} className="flex min-h-6 items-center gap-2 text-sm">
              <input type="radio" name="channel" className="size-4" checked={channel === v} onChange={() => setChannel(v)} />
              {l}
            </label>
          ))}
        </div>
        {channel === "both" && (
          <div className="space-y-1">
            <label className="flex min-h-6 items-center gap-2 text-sm">
              <input
                type="radio"
                name="both_mode"
                className="size-4"
                checked={bothMode === "both"}
                onChange={() => setBothMode("both")}
              />
              Писать и в WhatsApp, и на почту всем, у кого есть адрес
            </label>
            <label className="flex min-h-6 items-center gap-2 text-sm">
              <input
                type="radio"
                name="both_mode"
                className="size-4"
                checked={bothMode === "wa_first"}
                onChange={() => setBothMode("wa_first")}
              />
              Сначала WhatsApp; на почту — только тем, у кого нет мобильного
            </label>
          </div>
        )}
      </Section>
      )}

      <Section n={EMAIL_ENABLED ? 3 : 2} title="Текст">
        <Hint />
        {usesWa && (
          <div className="space-y-2">
            <Label htmlFor="wa">Сообщение в WhatsApp</Label>
            <textarea
              id="wa"
              className={textareaCls}
              value={waTemplate}
              onChange={(e) => setWaTemplate(e.target.value)}
              maxLength={TEMPLATE_MAX}
              placeholder="{Здравствуйте|Добрый день}, {название}! Мы помогаем кофейням в городе {город}…"
            />
            <Button type="button" variant="outline" size="sm" onClick={() => onPreview("wa", waTemplate)} disabled={pending}>
              Показать 3 варианта
            </Button>
            {previewBox("wa")}
          </div>
        )}
        {usesEmail && (
          <div className="space-y-2">
            <Label htmlFor="subject">Тема письма</Label>
            <Input id="subject" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={SUBJECT_MAX} />
            <Label htmlFor="em">Текст письма</Label>
            <textarea
              id="em"
              className={textareaCls}
              value={emailTemplate}
              onChange={(e) => setEmailTemplate(e.target.value)}
              maxLength={TEMPLATE_MAX}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onPreview("em", emailTemplate)}
              disabled={pending}
            >
              Показать 3 варианта
            </Button>
            {previewBox("em")}
            <p className="text-xs text-muted-foreground">Ссылку «Отписаться» мы добавим в конец письма сами.</p>
          </div>
        )}
      </Section>

      <Section n={EMAIL_ENABLED ? 4 : 3} title="Когда">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="country">Страна получателей</Label>
            <select id="country" className={selectCls} value={country} onChange={(e) => setCountry(e.target.value)}>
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
                <label key={d} className="flex min-h-6 items-center gap-1 text-sm">
                  <input type="checkbox" className="size-4" checked={days.includes(d)} onChange={() => toggleDay(d)} />
                  {l}
                </label>
              ))}
            </div>
            {days.length > 0 && <p className="text-xs text-muted-foreground">Выбрано: {describeDays(days)}</p>}
          </fieldset>
        </div>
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
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">Старт</legend>
          <label className="flex min-h-6 items-center gap-2 text-sm">
            <input type="radio" name="start" className="size-4" checked={startMode === "now"} onChange={() => setStartMode("now")} />
            Сразу после запуска
          </label>
          <label className="flex min-h-6 items-center gap-2 text-sm">
            <input type="radio" name="start" className="size-4" checked={startMode === "later"} onChange={() => setStartMode("later")} />
            В указанное время (по времени вашего устройства)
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
      </Section>

      <Section n={EMAIL_ENABLED ? 5 : 4} title="Паузы между сообщениями">
        <p className="text-xs text-muted-foreground">
          Это защита номера от блокировки. Значения по умолчанию — минимум, их можно только увеличить.
        </p>
        {usesWa && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="wmin">WhatsApp: от, сек</Label>
              <Input id="wmin" type="number" inputMode="numeric" min={DELAY_DEFAULTS.wa_delay_min} value={waMin} onChange={(e) => setWaMin(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="wmax">WhatsApp: до, сек</Label>
              <Input id="wmax" type="number" inputMode="numeric" min={DELAY_DEFAULTS.wa_delay_max} value={waMax} onChange={(e) => setWaMax(e.target.value)} />
            </div>
          </div>
        )}
        {usesEmail && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="emin">Email: от, сек</Label>
              <Input id="emin" type="number" inputMode="numeric" min={DELAY_DEFAULTS.email_delay_min} value={emMin} onChange={(e) => setEmMin(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="emax">Email: до, сек</Label>
              <Input id="emax" type="number" inputMode="numeric" min={DELAY_DEFAULTS.email_delay_max} value={emMax} onChange={(e) => setEmMax(e.target.value)} />
            </div>
          </div>
        )}
      </Section>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => save(false)} disabled={pending}>
          Сохранить черновик
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Подождите…" : "Запустить"}
        </Button>
      </div>
    </form>
  );
}
