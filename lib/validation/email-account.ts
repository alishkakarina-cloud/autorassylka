import { z } from "zod";

export const SMTP_PORTS = [465, 587, 25, 2525] as const;
export const IMAP_PORTS = [993, 143] as const;

export const EMAIL_PRESETS = [
  { id: "gmail", label: "Gmail (пароль приложения)", host: "smtp.gmail.com", port: 465, imapHost: "imap.gmail.com" },
  { id: "yandex", label: "Yandex", host: "smtp.yandex.ru", port: 465, imapHost: "imap.yandex.ru" },
  { id: "mailru", label: "Mail.ru", host: "smtp.mail.ru", port: 465, imapHost: "imap.mail.ru" },
  { id: "other", label: "Другая", host: "", port: 465, imapHost: "" },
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
    // Входящие (IMAP): логин и пароль те же, что для отправки.
    imap_host: z
      .string()
      .trim()
      .toLowerCase()
      .refine((h) => h === "" || HOST_RE.test(h) || IPV4_RE.test(h), "Укажите адрес сервера входящих, например imap.gmail.com")
      .optional(),
    imap_port: z
      .number()
      .refine((p) => (IMAP_PORTS as readonly number[]).includes(p), "Порт входящих: 993 или 143")
      .optional(),
    imap_enabled: z.boolean().optional(),
  })
  .refine((v) => !(v.imap_enabled ?? true) || !!v.imap_host || v.imap_host === undefined, {
    message: "Укажите сервер входящих или снимите галочку «Читать входящие»",
    path: ["imap_host"],
  })
  .transform((v) => {
    const imap_port = v.imap_port ?? 993;
    return {
      ...v,
      smtp_secure: v.smtp_secure ?? v.smtp_port === 465,
      imap_host: v.imap_host || null,
      imap_port,
      imap_secure: imap_port === 993,
      imap_enabled: (v.imap_enabled ?? true) && !!v.imap_host,
    };
  });

export type EmailAccountInput = z.input<typeof emailAccountSchema>;
