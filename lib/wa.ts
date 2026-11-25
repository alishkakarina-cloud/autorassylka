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
