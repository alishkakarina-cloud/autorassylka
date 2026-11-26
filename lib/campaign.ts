import type { Database } from "@/lib/supabase/types";

export type CampaignRow = Database["public"]["Tables"]["campaigns"]["Row"];
export type CampaignStatus = "draft" | "scheduled" | "running" | "paused" | "done" | "cancelled";
export type CampaignChannel = "whatsapp" | "email" | "both";

const LABELS: Record<CampaignStatus, string> = {
  draft: "Черновик",
  scheduled: "Запланирована",
  running: "Идёт",
  paused: "На паузе",
  done: "Завершена",
  cancelled: "Отменена",
};

export function campaignStatusLabel(status: string): string {
  return LABELS[status as CampaignStatus] ?? status;
}

export const CHANNEL_LABELS: Record<string, string> = {
  whatsapp: "WhatsApp",
  email: "Email",
  both: "WhatsApp + Email",
};

/** Пока кампания в этих статусах, карточка обновляется сама. */
export const isLive = (status: string) => status === "running" || status === "scheduled";

// ===== Окно отправки (копия логики scraper/src/send/schedule.ts) =====

const TZ: Record<string, string> = {
  KG: "Asia/Bishkek",
  KZ: "Asia/Almaty",
  RU: "Europe/Moscow",
  UZ: "Asia/Tashkent",
  AE: "Asia/Dubai",
  TR: "Europe/Istanbul",
  US: "America/New_York",
  DE: "Europe/Berlin",
};

export function timezoneFor(country: string): string {
  return TZ[country.trim().toUpperCase()] ?? "UTC";
}

const WEEKDAY: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
const WEEKDAY_RU = ["", "пн", "вт", "ср", "чт", "пт", "сб", "вс"];

export type SendWindow = { country: string; days: number[]; hour_from: number; hour_to: number };

function localParts(now: Date, country: string): { weekday: number; hour: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezoneFor(country),
    weekday: "short",
    hour: "numeric",
    hourCycle: "h23",
  }).formatToParts(now);
  const wd = WEEKDAY[parts.find((p) => p.type === "weekday")!.value];
  const hour = Number(parts.find((p) => p.type === "hour")!.value) % 24;
  return { weekday: wd, hour };
}

/** days: 1=пн … 7=вс; окно [hour_from, hour_to) по местному времени страны кампании. */
export function inSendWindow(now: Date, c: SendWindow): boolean {
  const { weekday, hour } = localParts(now, c.country);
  return c.days.includes(weekday) && hour >= c.hour_from && hour < c.hour_to;
}

/** Ближайшее открытие окна: день недели и час по местному времени (шаг — час, до 8 суток вперёд). */
export function nextWindowOpening(now: Date, c: SendWindow): { weekday: number; hour: number } | null {
  const HOUR = 3600_000;
  const start = Math.ceil(now.getTime() / HOUR) * HOUR;
  for (let i = 0; i <= 8 * 24; i++) {
    const t = new Date(start + i * HOUR);
    if (inSendWindow(t, c)) {
      const { weekday } = localParts(t, c.country);
      return { weekday, hour: c.hour_from };
    }
  }
  return null;
}

export function describeWindowOpening(o: { weekday: number; hour: number }): string {
  return `${WEEKDAY_RU[o.weekday]} ${String(o.hour).padStart(2, "0")}:00`;
}

export function describeDays(days: number[]): string {
  return [...days].sort((a, b) => a - b).map((d) => WEEKDAY_RU[d]).join(", ");
}

// ===== Предупреждения на карточке =====

type WaAcc = { phone: string | null; status: string; paused_until: string | null };
type EmailAcc = { from_email: string; status: string; paused_until: string | null };

export function campaignWarnings(a: {
  campaign: { channel: string; status: string } & SendWindow;
  waAccounts: WaAcc[];
  emailAccounts: Array<Partial<EmailAcc> & { status: string; paused_until: string | null }>;
  now: Date;
}): string[] {
  const { campaign: c, waAccounts, emailAccounts, now } = a;
  if (!["scheduled", "running", "paused"].includes(c.status)) return [];
  const out: string[] = [];
  const usesWa = c.channel === "whatsapp" || c.channel === "both";
  const usesEmail = c.channel === "email" || c.channel === "both";
  const isPaused = (s: string | null) => !!s && new Date(s).getTime() > now.getTime();

  if (usesWa) {
    const working = waAccounts.filter((w) => w.status === "connected" && !isPaused(w.paused_until));
    for (const w of waAccounts) {
      if (w.status === "banned") out.push(`Номер ${w.phone ?? "без номера"} заблокирован WhatsApp`);
      else if (w.status === "connected" && isPaused(w.paused_until)) {
        out.push(`Номер ${w.phone ?? "без номера"} на паузе после ошибок`);
      }
    }
    if (!waAccounts.some((w) => w.status === "connected")) out.push("Нет подключённых номеров — рассылка ждёт");
    else if (working.length === 0 && out.length === 0) out.push("Все номера на паузе — рассылка ждёт");
  }
  if (usesEmail) {
    if (!emailAccounts.some((e) => e.status === "ok")) out.push("Нет рабочих почтовых ящиков — рассылка ждёт");
    else if (emailAccounts.filter((e) => e.status === "ok").every((e) => isPaused(e.paused_until))) {
      out.push("Все почтовые ящики на паузе — рассылка ждёт");
    }
  }
  if (c.status !== "paused" && !inSendWindow(now, c)) {
    const next = nextWindowOpening(now, c);
    out.push(
      next ? `Сейчас вне окна отправки — продолжим в ${describeWindowOpening(next)}` : "Сейчас вне окна отправки",
    );
  }
  return out;
}

// ===== Подсчёт получателей =====

export type RecipientLead = {
  lead_id: string | null;
  phone: string | null;
  phone_is_mobile: boolean | null;
  email: string | null;
};

/** Телефон в виде E.164-подобной строки: + и только цифры. */
export function normalizePhone(p: string | null | undefined): string | null {
  if (!p) return null;
  const digits = p.replace(/\D/g, "");
  return digits ? `+${digits}` : null;
}

export function normalizeEmail(e: string | null | undefined): string | null {
  const v = e?.trim().toLowerCase();
  return v ? v : null;
}

/** Куда писать этому лиду. wa_first: почта — только тем, у кого нет мобильного. */
export function leadAddresses(
  l: RecipientLead,
  channel: string,
  bothMode: string,
): { wa: string | null; email: string | null } {
  const isMobile = l.phone_is_mobile === true;
  const wa = (channel === "whatsapp" || channel === "both") && isMobile ? normalizePhone(l.phone) : null;
  let email = channel === "email" || channel === "both" ? normalizeEmail(l.email) : null;
  if (channel === "both" && bothMode === "wa_first" && isMobile) email = null;
  return { wa, email };
}

export function candidateValues(leads: RecipientLead[], channel: string, bothMode: string): string[] {
  const set = new Set<string>();
  for (const l of leads) {
    const a = leadAddresses(l, channel, bothMode);
    if (a.wa) set.add(a.wa);
    if (a.email) set.add(a.email);
  }
  return [...set];
}

export function tallyRecipients(
  leads: RecipientLead[],
  isStopped: (value: string) => boolean,
  channel: string,
  bothMode: string,
): { wa: number; email: number; stopped: number } {
  let wa = 0;
  let email = 0;
  let stopped = 0;
  for (const l of leads) {
    const a = leadAddresses(l, channel, bothMode);
    if (a.wa) {
      if (isStopped(a.wa)) stopped++;
      else wa++;
    }
    if (a.email) {
      if (isStopped(a.email)) stopped++;
      else email++;
    }
  }
  return { wa, email, stopped };
}

// ===== Фильтры лидов кампании =====

type Filterable<T> = {
  eq(col: string, v: unknown): T;
  in(col: string, v: string[]): T;
  not(col: string, op: string, v: unknown): T;
  is(col: string, v: null): T;
  gte(col: string, v: number): T;
  lte(col: string, v: number): T;
  or(f: string): T;
};

/** Фильтры лидов кампании (ключи как в поиске) поверх запроса к my_leads. notContacted обрабатывается отдельно. */
export function applyRecipientFilters<T extends Filterable<T>>(query: T, searchIds: string[], f: Record<string, unknown>): T {
  let q = query;
  if (searchIds.length) q = q.in("search_id", searchIds);
  const has = (col: string, v: unknown) => {
    if (v === true) q = q.not(col, "is", null);
    else if (v === false) q = q.is(col, null);
  };
  has("phone", f.hasPhone);
  has("email", f.hasEmail);
  has("website", f.hasWebsite);
  has("instagram", f.hasInstagram);
  if (f.hasWhatsapp === true) q = q.eq("phone_is_mobile", true);
  else if (f.hasWhatsapp === false) q = q.or("phone_is_mobile.is.null,phone_is_mobile.eq.false");
  if (typeof f.ratingMin === "number") q = q.gte("rating", f.ratingMin);
  if (typeof f.ratingMax === "number") q = q.lte("rating", f.ratingMax);
  if (typeof f.reviewsMin === "number") q = q.gte("reviews_count", f.reviewsMin);
  if (typeof f.reviewsMax === "number") q = q.lte("reviews_count", f.reviewsMax);
  return q;
}

/** Строка кампании → вход схемы (для повторной проверки на сервере). */
export function rowToInput(r: CampaignRow) {
  return {
    name: r.name,
    channel: r.channel,
    both_mode: r.both_mode,
    search_ids: r.search_ids,
    lead_filters: r.lead_filters ?? {},
    wa_template: r.wa_template,
    email_subject: r.email_subject,
    email_template: r.email_template,
    country: r.country,
    days: r.days,
    hour_from: r.hour_from,
    hour_to: r.hour_to,
    wa_delay_min: r.wa_delay_min,
    wa_delay_max: r.wa_delay_max,
    email_delay_min: r.email_delay_min,
    email_delay_max: r.email_delay_max,
    start_at: r.start_at,
  };
}
