"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { INSTAGRAM_ENABLED, triToBool, type Tri } from "@/lib/search";
import { COUNTRIES, TWOGIS_COUNTRIES } from "@/lib/validation/search";
import { createSearch } from "../actions";

const NICHES = [
  "строительные компании (ПТО)",
  "инженерные сети и электромонтаж (ПТО)",
  "металлоконструкции и фасады (ПТО)",
  "дорожное строительство (ПТО)",
  "проектирование и технадзор (ПТО)",
  "заводы ЖБИ и бетон (ручной учёт)",
  "грузоперевозки и логистика (ручной учёт)",
  "управляющие компании и ЖКХ (ручной учёт)",
  "производственные цеха (ручной учёт)",
  "кофейня",
  "автосервис",
  "салон красоты",
  "стоматология",
  "фитнес-клуб",
  "ресторан",
  "магазин одежды",
];
const RATINGS = ["3", "3.5", "4", "4.5"];
const TRI_FIELDS = [
  ["hasWebsite", "Сайт"],
  ["hasPhone", "Телефон"],
  ["hasEmail", "Email"],
  ["hasInstagram", "Instagram"],
] as const;
const COUNTS = ["20", "50", "100"] as const;

const selectCls =
  "h-11 md:h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function RatingSelect({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <select id={id} className={selectCls} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">—</option>
      {RATINGS.map((r) => (
        <option key={r} value={r}>
          {r}
        </option>
      ))}
    </select>
  );
}

export function SearchForm({ quotaLeft }: { quotaLeft: number | null }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [niche, setNiche] = useState("");
  const [offer, setOffer] = useState("");
  const [country, setCountry] = useState("KG");
  const [city, setCity] = useState("Бишкек");
  const [google, setGoogle] = useState(true);
  const [twogis, setTwogis] = useState(true);
  const [instagram, setInstagram] = useState(false);
  const [ratingMin, setRatingMin] = useState("");
  const [ratingMax, setRatingMax] = useState("");
  const [reviewsMin, setReviewsMin] = useState("");
  const [tri, setTri] = useState<Record<string, Tri>>({});
  const [maxLeads, setMaxLeads] = useState("50");
  const [onlyWa, setOnlyWa] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const twogisOk = TWOGIS_COUNTRIES.includes(country);
  const useTwogis = twogis && twogisOk;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const sources = [google && "google", useTwogis && "2gis", INSTAGRAM_ENABLED && instagram && "instagram"].filter(Boolean) as string[];
    const filters: Record<string, number | boolean> = {};
    if (ratingMin) filters.ratingMin = Number(ratingMin);
    if (ratingMax) filters.ratingMax = Number(ratingMax);
    if (reviewsMin.trim() !== "") filters.reviewsMin = Number(reviewsMin);
    for (const [k] of TRI_FIELDS) {
      const b = triToBool(tri[k] ?? "any");
      if (b !== undefined) filters[k] = b;
    }
    if (onlyWa) filters.hasWhatsapp = true;
    startTransition(async () => {
      const res = await createSearch({ niche, offer: offer.trim() || undefined, country, city, sources, filters, max_leads: Number(maxLeads) });
      if (!res.ok) {
        setError(res.error);
        toast.error(res.error);
        return;
      }
      toast.success("Поиск запущен");
      router.push(`/app/searches/${res.id}`);
    });
  }

  const fieldCls = "text-base font-semibold";

  return (
    <form onSubmit={submit} className="space-y-4 sm:space-y-7">
      <div className="space-y-2">
        <Label htmlFor="niche" className={fieldCls}>
          Кого ищем?
        </Label>
        <Input
          id="niche"
          value={niche}
          onChange={(e) => setNiche(e.target.value)}
          placeholder="например, швейные цеха или стоматологии"
          required
          minLength={2}
          maxLength={100}
          className="text-base"
        />
        <div className="flex flex-wrap gap-1.5 sm:gap-2">
          {NICHES.map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setNiche(n)}
              aria-pressed={niche === n}
              className={
                "min-h-11 rounded-full border px-3 text-sm sm:px-4 focus-visible:outline-2 focus-visible:outline-offset-2 " +
                (niche === n ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")
              }
            >
              {n}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="offer" className={fieldCls}>
          Что вы им предлагаете?
        </Label>
        <textarea
          id="offer"
          value={offer}
          onChange={(e) => setOffer(e.target.value)}
          placeholder="например: автоматизирую учёт и отчётность через WhatsApp, чтобы директор видел всё на одном экране"
          maxLength={600}
          rows={3}
          className="w-full rounded-lg border border-input bg-card px-3 py-2 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        />
        <p className="text-sm text-muted-foreground">
          ИИ найдёт компании по любой нише, прочитает про каждую и оценит от 0 до 10, кому это предложение нужнее всего. Лучшие будут вверху.
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="city" className={fieldCls}>
          Город
        </Label>
        <Input
          id="city"
          value={city}
          onChange={(e) => setCity(e.target.value)}
          placeholder="например, Бишкек"
          required
          maxLength={100}
          className="text-base"
        />
      </div>

      <fieldset className="space-y-2">
        <legend className={fieldCls + " mb-1"}>Сколько компаний?</legend>
        <div className="grid grid-cols-3 gap-2" role="group">
          {COUNTS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setMaxLeads(c)}
              aria-pressed={maxLeads === c}
              className={
                "min-h-11 rounded-md border text-base sm:min-h-12 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 " +
                (maxLeads === c ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")
              }
            >
              {c}
            </button>
          ))}
        </div>
        {quotaLeft !== null && (
          <p className="text-sm text-muted-foreground">Осталось клиентов в этом месяце: {quotaLeft}</p>
        )}
      </fieldset>

      <label className="flex min-h-11 items-center gap-3 text-base">
        <input type="checkbox" className="size-5" checked={onlyWa} onChange={(e) => setOnlyWa(e.target.checked)} />
        <span>
          Только с WhatsApp
          <span className="block text-sm text-muted-foreground">Так сообщения дойдут. Рекомендуем оставить.</span>
        </span>
      </label>

      <details className="rounded-lg border">
        <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-medium">Дополнительно</summary>
        <div className="space-y-4 border-t p-3 sm:space-y-6 sm:p-4">
          <div className="space-y-2">
            <Label htmlFor="country">Страна</Label>
            <select id="country" className={selectCls} value={country} onChange={(e) => setCountry(e.target.value)}>
              {COUNTRIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="max">Своё число компаний (до 200)</Label>
            <Input
              id="max"
              type="number"
              inputMode="numeric"
              min={1}
              max={200}
              value={maxLeads}
              onChange={(e) => setMaxLeads(e.target.value)}
              required
            />
          </div>

          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium">Где искать</legend>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" className="size-5" checked={google} onChange={(e) => setGoogle(e.target.checked)} />
              Google Карты
            </label>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-5"
                checked={useTwogis}
                disabled={!twogisOk}
                onChange={(e) => setTwogis(e.target.checked)}
              />
              2ГИС
              {!twogisOk && <span className="text-muted-foreground">— только Кыргызстан и Казахстан</span>}
            </label>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-5"
                checked={INSTAGRAM_ENABLED && instagram}
                disabled={!INSTAGRAM_ENABLED}
                onChange={(e) => setInstagram(e.target.checked)}
              />
              Дополнить данными из Instagram
              {!INSTAGRAM_ENABLED && <span className="text-muted-foreground">— скоро</span>}
            </label>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="mb-1 text-sm font-medium">Отбор</legend>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
              <div className="space-y-2">
                <Label htmlFor="rmin">Рейтинг от</Label>
                <RatingSelect id="rmin" value={ratingMin} onChange={setRatingMin} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="rmax">Рейтинг до</Label>
                <RatingSelect id="rmax" value={ratingMax} onChange={setRatingMax} />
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
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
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
          </fieldset>
        </div>
      </details>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="sticky bottom-0 z-30 -mx-4 border-t bg-background/95 px-4 py-2 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
        <Button type="submit" size="lg" disabled={pending} className="w-full text-base sm:w-auto sm:min-w-48">
          {pending ? "Запускаем…" : "Найти"}
        </Button>
      </div>
    </form>
  );
}
