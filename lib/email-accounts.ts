import type { Database } from "@/lib/supabase/types";

/** Колонки, доступные клиенту (smtp_password_enc клиенту не отдаётся). */
export const EMAIL_ACCOUNT_COLUMNS =
  "id, owner_id, label, from_name, from_email, smtp_host, smtp_port, smtp_secure, smtp_user, status, last_error, daily_limit, paused_until, verified_at, created_at, imap_host, imap_enabled, imap_status, imap_error";

export type EmailAccount = Pick<
  Database["public"]["Tables"]["email_accounts"]["Row"],
  | "id"
  | "owner_id"
  | "label"
  | "from_name"
  | "from_email"
  | "smtp_host"
  | "smtp_port"
  | "smtp_secure"
  | "smtp_user"
  | "status"
  | "last_error"
  | "daily_limit"
  | "paused_until"
  | "verified_at"
  | "created_at"
  | "imap_host"
  | "imap_enabled"
  | "imap_status"
  | "imap_error"
>;

export function emailStatusLabel(status: string): string {
  switch (status) {
    case "verifying":
      return "Проверяется";
    case "ok":
      return "Подключён";
    case "error":
      return "Ошибка";
    case "paused":
      return "Пауза";
    default:
      return status;
  }
}

const KNOWN_IMAP: Record<string, string> = {
  "smtp.gmail.com": "imap.gmail.com",
  "smtp.yandex.ru": "imap.yandex.ru",
  "smtp.mail.ru": "imap.mail.ru",
};

/** Сервер входящих по серверу отправки (копия логики воркера scraper/src/inbox/imap.ts): smtp.X → imap.X. */
export function deriveImapHost(smtpHost: string | null | undefined): string | null {
  const h = (smtpHost ?? "").trim().toLowerCase();
  if (KNOWN_IMAP[h]) return KNOWN_IMAP[h];
  return /^smtp\.[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) ? `imap.${h.slice(5)}` : null;
}
