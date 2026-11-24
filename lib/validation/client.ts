import { z } from "zod";

/** Строго ГГГГ-ММ-ДД и существующая дата (2026-02-31 не проходит). */
function isRealDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export const clientIdSchema = z.string().uuid();

export const clientSchema = z.object({
  email: z.string().trim().email(),
  full_name: z.string().trim().min(1).max(100),
  tariff_name: z.string().trim().min(1).max(50),
  max_leads_month: z.number().int().min(0).max(100000),
  max_messages_day: z.number().int().min(0).max(10000),
  max_wa_accounts: z.number().int().min(0).max(50),
  max_email_accounts: z.number().int().min(0).max(50),
  access_until: z.string().refine(isRealDate, "Некорректная дата").nullable(),
});

export type ClientInput = z.infer<typeof clientSchema>;
