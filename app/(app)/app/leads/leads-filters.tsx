import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { LeadsQuery } from "@/lib/leads";

const TRI = [
  { name: "hasPhone", label: "Телефон" },
  { name: "hasWhatsapp", label: "WhatsApp" },
  { name: "hasEmail", label: "Email" },
  { name: "hasWebsite", label: "Сайт" },
  { name: "hasInstagram", label: "Instagram" },
] as const;

const selectClass =
  "h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** Обычная GET-форма: работает без JavaScript, при отправке сбрасывает страницу на первую. */
export function LeadsFilters({ query }: { query: LeadsQuery }) {
  return (
    <form method="get" className="mb-4 grid gap-3 rounded-lg border p-3 sm:grid-cols-3 lg:grid-cols-4">
      {query.search && <input type="hidden" name="search" value={query.search} />}
      <label className="grid gap-1 text-sm sm:col-span-3 lg:col-span-1">
        <span className="text-muted-foreground">Название</span>
        <Input name="q" defaultValue={query.q ?? ""} maxLength={100} placeholder="Поиск по названию" />
      </label>
      {TRI.map((f) => (
        <label key={f.name} className="grid gap-1 text-sm">
          <span className="text-muted-foreground">{f.label}</span>
          <select name={f.name} defaultValue={query[f.name] ?? ""} className={selectClass}>
            <option value="">Не важно</option>
            <option value="1">Есть</option>
            <option value="0">Нет</option>
          </select>
        </label>
      ))}
      <label className="grid gap-1 text-sm">
        <span className="text-muted-foreground">Рейтинг от</span>
        <select name="ratingMin" defaultValue={query.ratingMin ?? ""} className={selectClass}>
          <option value="">Любой</option>
          {[1, 2, 3, 4, 4.5].map((r) => (
            <option key={r} value={r}>
              {r}+
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-sm">
        <span className="text-muted-foreground">Оценка ИИ от</span>
        <select name="aiMin" defaultValue={query.aiMin ?? ""} className={selectClass}>
          <option value="">Любая</option>
          {[3, 4, 5, 6, 7, 8, 9].map((n) => (
            <option key={n} value={n}>
              {n}+
            </option>
          ))}
        </select>
      </label>
      <div className="flex items-end gap-2 sm:col-span-3 lg:col-span-1">
        <Button type="submit">Показать</Button>
        <Button asChild variant="outline">
          <Link href={query.search ? `/app/leads?search=${query.search}` : "/app/leads"}>Сбросить</Link>
        </Button>
      </div>
    </form>
  );
}
