import { z } from "zod";

export const clientSchema = z.object({
  email: z.string().trim().email(),
  full_name: z.string().trim().min(1).max(100),
  tariff_name: z.string().trim().min(1).max(50),
  max_leads_month: z.number().int().min(0).max(100000),
  max_messages_day: z.number().int().min(0).max(10000),
  max_wa_accounts: z.number().int().min(0).max(50),
  max_email_accounts: z.number().int().min(0).max(50),
  access_until: z
    .string()
    .refine((s) => !Number.isNaN(Date.parse(s)), "Некорректная дата")
    .nullable(),
});

export type ClientInput = z.infer<typeof clientSchema>;
