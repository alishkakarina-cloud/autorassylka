export type ThreadLike = {
  channel: string | null;
  counterpart: string | null;
  lead_name: string | null;
  unread_count: number | null;
};

export type InboxFilter = "all" | "unread" | "whatsapp" | "email";

export const FILTER_LABELS: Record<InboxFilter, string> = {
  all: "Все",
  unread: "Непрочитанные",
  whatsapp: "WhatsApp",
  email: "Почта",
};

export function threadTitle(t: { lead_name: string | null; counterpart: string | null }): string {
  return t.lead_name?.trim() || t.counterpart?.trim() || "Без имени";
}

export function channelLabel(channel: string | null): string {
  if (channel === "whatsapp") return "WhatsApp";
  if (channel === "email") return "Почта";
  return "";
}

const MONTHS = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** «14:05» сегодня, «вчера», «12 ноя», в прошлых годах — «3 дек 2025». */
export function formatTime(value: Date | string | null | undefined, now: Date): string {
  if (!value) return "";
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return "";
  const days = Math.round((startOfDay(now) - startOfDay(d)) / 86400000);
  if (days === 0) return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (days === 1) return "вчера";
  const base = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === now.getFullYear() ? base : `${base} ${d.getFullYear()}`;
}

export function threadKey(channel: string, counterpart: string): string {
  return `${channel}:${counterpart}`;
}

export function parseThreadKey(v: unknown): { channel: "whatsapp" | "email"; counterpart: string } | null {
  if (typeof v !== "string") return null;
  const i = v.indexOf(":");
  if (i < 0) return null;
  const channel = v.slice(0, i);
  const counterpart = v.slice(i + 1).trim();
  if ((channel !== "whatsapp" && channel !== "email") || !counterpart) return null;
  return { channel, counterpart };
}

export function filterThreads<T extends ThreadLike>(threads: T[], filter: InboxFilter, search: string): T[] {
  const q = search.trim().toLowerCase();
  return threads.filter((t) => {
    if (filter === "unread" && !(t.unread_count && t.unread_count > 0)) return false;
    if ((filter === "whatsapp" || filter === "email") && t.channel !== filter) return false;
    if (!q) return true;
    return (t.lead_name ?? "").toLowerCase().includes(q) || (t.counterpart ?? "").toLowerCase().includes(q);
  });
}

export function unreadThreadsCount(threads: { unread_count: number | null }[]): number {
  return threads.filter((t) => (t.unread_count ?? 0) > 0).length;
}
