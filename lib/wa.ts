import type { Database } from "@/lib/supabase/types";

export type WaAccount = Database["public"]["Tables"]["wa_accounts"]["Row"];
export type WaStatus = "pending" | "creating" | "qr" | "connected" | "disconnected" | "failed" | "banned";

/** Через сколько «Ожидания» считаем, что сервер подключения не отвечает. */
export const WA_PENDING_TIMEOUT_MS = 2 * 60 * 1000;

const LABELS: Record<WaStatus, string> = {
  pending: "Ожидание",
  creating: "Ожидание",
  qr: "Сканируйте QR",
  connected: "Подключён",
  disconnected: "Отключён",
  failed: "Ошибка",
  banned: "Заблокирован",
};

export function waStatusLabel(status: string): string {
  return LABELS[status as WaStatus] ?? status;
}

export type WaConnectHint = "server-unavailable" | null;

/** Подсказка в диалоге подключения: строка висит в «Ожидании» дольше 2 минут — n8n/Evolution не забирают её. */
export function waConnectHint(
  row: Pick<WaAccount, "status" | "created_at"> & { connect_started_at?: string | null },
  now: Date,
): WaConnectHint {
  if (row.status !== "pending") return null;
  const started = row.connect_started_at ?? row.created_at;
  if (!started) return null;
  return now.getTime() - new Date(started).getTime() > WA_PENDING_TIMEOUT_MS ? "server-unavailable" : null;
}

/** Evolution отдаёт QR уже с префиксом data:image/png;base64, — но на всякий случай добавляем его сами. */
export function qrImageSrc(qr: string | null | undefined): string | null {
  if (!qr) return null;
  return qr.startsWith("data:") ? qr : `data:image/png;base64,${qr}`;
}

/** Свободные слоты: строки с ошибкой лимит не занимают (как wa_slots_left() в базе). */
export function waSlotsLeft(maxAccounts: number, rows: Pick<WaAccount, "status">[]): number {
  return Math.max(0, maxAccounts - rows.filter((r) => r.status !== "failed").length);
}

/** Сколько живёт QR-код (как в n8n): дальше его надо показать заново. */
export const WA_QR_TTL_MS = 5 * 60 * 1000;

export type WaConnectKind =
  | "none" // номера нет — показываем кнопку «Показать QR-код»
  | "connected" // есть подключённый номер
  | "pending" // готовим QR
  | "qr" // QR готов, ждём сканирования
  | "expired" // QR устарел
  | "unavailable" // сервер подключения не отвечает
  | "failed" // ошибка / отключён — можно повторить
  | "banned"; // номер заблокирован — повтор не поможет

export type WaConnectView = { kind: WaConnectKind; row: WaAccount | null };

/** Что показать на странице подключения. Удаляемые номера не считаются. */
export function waConnectView(rows: WaAccount[], now: Date): WaConnectView {
  const live = rows.filter((r) => !r.delete_requested);
  const connected = live.find((r) => r.status === "connected");
  if (connected) return { kind: "connected", row: connected };
  const row = [...live].sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "")).at(-1) ?? null;
  if (!row) return { kind: "none", row: null };
  switch (row.status) {
    case "qr": {
      if (!qrImageSrc(row.qr_base64)) return { kind: "pending", row };
      const at = row.qr_updated_at ? new Date(row.qr_updated_at).getTime() : null;
      return { kind: at !== null && now.getTime() - at > WA_QR_TTL_MS ? "expired" : "qr", row };
    }
    case "pending":
    case "creating":
      return { kind: waConnectHint(row, now) === "server-unavailable" ? "unavailable" : "pending", row };
    case "banned":
      return { kind: "banned", row };
    default:
      return { kind: "failed", row };
  }
}
