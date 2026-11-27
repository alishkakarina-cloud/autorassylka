import { emailStatusLabel } from "@/lib/email-accounts";
import { waStatusLabel } from "@/lib/wa";

export type StatsCounts = {
  total: number;
  pending: number;
  sent: number;
  failed: number;
  skipped: number;
  delivered: number;
  read: number;
  replied: number;
  unsubscribed: number;
};

export type Period = "7" | "30" | "all";

export const PERIOD_LABELS: Record<Period, string> = { "7": "7 дней", "30": "30 дней", all: "Всё время" };

export function parsePeriod(v: string | string[] | undefined): Period {
  return v === "7" || v === "30" ? v : "all";
}

/** «12,5 %»; «—», если делить не на что. */
export function percent(a: number, b: number): string {
  if (!b) return "—";
  const v = Math.round((a / b) * 1000) / 10;
  return `${String(v).replace(".", ",")} %`;
}

export function sumStats(rows: Partial<StatsCounts>[]): StatsCounts {
  const acc: StatsCounts = { total: 0, pending: 0, sent: 0, failed: 0, skipped: 0, delivered: 0, read: 0, replied: 0, unsubscribed: 0 };
  for (const r of rows) for (const k of Object.keys(acc) as (keyof StatsCounts)[]) acc[k] += r[k] ?? 0;
  return acc;
}

/** Кампания попадает в период, если создана за последние N дней. */
export function inPeriod(createdAt: string, period: Period, now: Date): boolean {
  if (period === "all") return true;
  return new Date(createdAt).getTime() >= now.getTime() - Number(period) * 86400000;
}

export function accountStatusLabel(kind: string, status: string): string {
  return kind === "wa" ? waStatusLabel(status) : emailStatusLabel(status);
}
