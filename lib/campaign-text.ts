import { describeWindowOpening, inSendWindow, nextWindowOpening, timezoneFor, type SendWindow } from "@/lib/campaign";

/** Автоназвание рассылки: «Кофейня · Бишкек · 28 ноя». */
export function autoCampaignName(niche: string, city: string, now: Date): string {
  const n = niche.trim();
  const head = n ? n.charAt(0).toUpperCase() + n.slice(1) : "Рассылка";
  const date = `${now.getDate()} ${now.toLocaleDateString("ru-RU", { month: "long" }).slice(0, 3)}`;
  return [head, city.trim(), date].filter(Boolean).join(" · ").slice(0, 100);
}

/** «завтра в 10:00», «сегодня в 10:00» или «в пн 10:00». */
export function describeNextSend(now: Date, c: SendWindow): string | null {
  const next = nextWindowOpening(now, c);
  if (!next) return null;
  const tz = timezoneFor(c.country);
  const wd = (d: Date) =>
    ({ Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 })[
      new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(d) as string
    ] ?? 0;
  const today = wd(now);
  const hh = `${String(next.hour).padStart(2, "0")}:00`;
  const hourNow = Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(now)) % 24;
  if (next.weekday === today && hourNow < next.hour) return `сегодня в ${hh}`;
  if (next.weekday === (today % 7) + 1) return `завтра в ${hh}`;
  return describeWindowOpening(next).replace(/^(\S+) /, "в $1 ");
}

export type HeadlineInput = {
  status: string;
  sent: number;
  total: number;
  replied: number;
  window: SendWindow;
  now: Date;
};

/** Одна строка простыми словами про состояние рассылки. */
export function campaignHeadline(i: HeadlineInput): string {
  const { status, sent, total, replied } = i;
  const stat = `отправлено ${sent} из ${total}, ответили ${replied}`;
  switch (status) {
    case "draft":
      return "Черновик: рассылка ещё не запущена";
    case "scheduled":
      return sent === 0 ? "Запущена: первые сообщения уйдут в ближайшее время" : `Идёт: ${stat}`;
    case "running": {
      const base = `Идёт: ${stat}`;
      if (inSendWindow(i.now, i.window)) return base + ".";
      const next = describeNextSend(i.now, i.window);
      return next ? `${base}. Следующие сообщения уйдут ${next}` : base + ".";
    }
    case "paused":
      return `На паузе: ${stat}`;
    case "done":
      return `Готово: отправлено ${sent} из ${total}, ответили ${replied}`;
    case "cancelled":
      return `Остановлена: ${stat}`;
    default:
      return stat;
  }
}
