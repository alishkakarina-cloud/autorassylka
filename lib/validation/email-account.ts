import { z } from "zod";

export const SMTP_PORTS = [465, 587, 25, 2525] as const;

export const EMAIL_PRESETS = [
  { id: "gmail", label: "Gmail (пароль приложения)", host: "smtp.gmail.com", port: 465 },
  { id: "yandex", label: "Yandex", host: "smtp.yandex.ru", port: 465 },
  { id: "mailru", label: "Mail.ru", host: "smtp.mail.ru", port: 465 },
  { id: "other", label: "Другая", host: "", port: 465 },
] as const;

const HOST_RE = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/i;
const IPV4_RE = /^\d{1,3}(\.\d{1,3}){3}$/;

export const emailAccountSchema = z
  .object({
    label: z.string().trim().max(60).optional(),
    from_name: z.string().trim().min(1).max(100),
    from_email: z.string().trim().email().max(200),
    smtp_host: z
      .string()
      .trim()
      .toLowerCase()
      .refine((h) => HOST_RE.test(h) || IPV4_RE.test(h), "Укажите адрес сервера, например smtp.gmail.com"),
    smtp_port: z.number().refine((p) => (SMTP_PORTS as readonly number[]).includes(p), "Порт: 465, 587, 25 или 2525"),
    smtp_secure: z.boolean().optional(),
    smtp_user: z.string().trim().min(1).max(200),
    smtp_password: z.string().min(1).max(200),
  })
  .transform((v) => ({ ...v, smtp_secure: v.smtp_secure ?? v.smtp_port === 465 }));

export type EmailAccountInput = z.input<typeof emailAccountSchema>;
