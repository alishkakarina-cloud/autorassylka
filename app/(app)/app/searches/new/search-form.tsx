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
  "кофейня",
  "автосервис",
  "салон красоты",
  "стоматология",
  "фитнес-клуб",
  "ресторан",
  "магазин одежды",
  "строительная компания",
];
const RATINGS = ["3", "3.5", "4", "4.5"];
const TRI_FIELDS = [
  ["hasWebsite", "Сайт"],
  ["hasPhone", "Телефон"],
  ["hasEmail", "Email"],
  ["hasInstagram", "Instagram"],
  ["hasWhatsapp", "WhatsApp"],
] as const;

const selectCls =
  "h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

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
  const [country, setCountry] = useState("KG");
  const [city, setCity] = useState("");
  const [google, setGoogle] = useState(true);
  const [twogis, setTwogis] = useState(true);
  const [instagram, setInstagram] = useState(false);
  const [ratingMin, setRatingMin] = useState("");
  const [ratingMax, setRatingMax] = useState("");
  const [reviewsMin, setReviewsMin] = useState("");
  const [tri, setTri] = useState<Record<string, Tri>>({});
  const [maxLeads, setMaxLeads] = useState("100");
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
    startTransition(async () => {
      const res = await createSearch({ niche, country, city, sources, filters, max_leads: Number(maxLeads) });
      if (!res.ok) {
        setError(res.error);
        toast.error(res.error);
        return;
      }
      toast.success("Поиск создан");
      router.push(`/app/searches/${res.id}`);
    });
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <div className="space-y-2">
        <Label htmlFor="niche">Ниша</Label>
        <Input
          id="niche"
          value={niche}
          onChange={(e) => setNiche(e.target.value)}
          placeholder="например, кофейня"
          required
          minLength={2}
          maxLength={100}
        />
        <div className="flex flex-wrap gap-2">
          {NICHES.map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setNiche(n)}
              className="rounded-full border px-3 py-1 text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              {n}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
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
          <Label htmlFor="city">Город</Label>
          <Input
            id="city"
            value={city}
            onChange={(e) => setCity(e.target.value)}
            placeholder="например, Бишкек"
            required
            maxLength={100}
          />
        </div>
      </div>

      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">Источники</legend>
        <label className="flex min-h-6 items-center gap-2 text-sm">
          <input type="checkbox" className="size-4" checked={google} onChange={(e) => setGoogle(e.target.checked)} />
          Google Карты
        </label>
        <label className="flex min-h-6 items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4"
            checked={useTwogis}
            disabled={!twogisOk}
            onChange={(e) => setTwogis(e.target.checked)}
          />
          2ГИС
          {!twogisOk && <span className="text-muted-foreground">2ГИС — только Кыргызстан и Казахстан</span>}
        </label>
        <label className="flex min-h-6 items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4"
            checked={INSTAGRAM_ENABLED && instagram}
            disabled={!INSTAGRAM_ENABLED}
            onChange={(e) => setInstagram(e.target.checked)}
          />
          дополнить данными из Instagram
          {!INSTAGRAM_ENABLED && <span className="text-muted-foreground">Скоро: подключается администратором</span>}
        </label>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="mb-1 text-sm font-medium">Фильтры</legend>
        <div className="grid gap-4 sm:grid-cols-3">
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
        <div className="grid gap-4 sm:grid-cols-3">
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

      <div className="space-y-2">
        <Label htmlFor="max">Сколько лидов собрать</Label>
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
        {quotaLeft !== null && (
          <p className="text-sm text-muted-foreground">Осталось лидов в этом месяце: {quotaLeft}</p>
        )}
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" disabled={pending}>
        {pending ? "Создаём…" : "Запустить поиск"}
      </Button>
    </form>
  );
}
