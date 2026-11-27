// Отправка в WhatsApp через Evolution API (контейнер evolution в той же сети Docker).

export type SendFailKind = 'no_whatsapp' | 'banned' | 'disconnected' | 'recipient' | 'error';
export type SendResult = { ok: true; id: string | null } | { ok: false; kind: SendFailKind; message: string };

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  status: number;
  text(): Promise<string>;
}>;

export interface EvolutionConfig {
  url: string;
  apiKey: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}

function evolutionConfig(): EvolutionConfig {
  return { url: process.env.EVOLUTION_URL ?? 'http://evolution:8080', apiKey: process.env.EVOLUTION_API_KEY ?? '' };
}

const BAN = /\b(banned|blocked)\b|заблокир/i;
const DISCONNECTED = /not connected|connection closed|logged out|disconnected|instance[^"]{0,80}(does not exist|not found)/i;

/** Ошибка ответа Evolution → тип сбоя. */
export function classifyEvolutionError(status: number, body: string): { kind: SendFailKind; message: string } {
  const text = body.slice(0, 300);
  if (status === 403 && BAN.test(body)) return { kind: 'banned', message: `Номер заблокирован WhatsApp (${status})` };
  if (status === 401) {
    // Неверный API-ключ Evolution — проблема настройки, а не номера: номера не трогаем, сообщение вернётся в очередь.
    console.error('Evolution: неверный API-ключ (401) — проверьте EVOLUTION_API_KEY');
    return { kind: 'error', message: 'Evolution: неверный API-ключ' };
  }
  if (BAN.test(body) && /\b403\b/.test(body)) return { kind: 'banned', message: 'Номер заблокирован WhatsApp' };
  if (DISCONNECTED.test(body)) return { kind: 'disconnected', message: 'Номер отключён от WhatsApp' };
  if (status === 400 && /"exists"\s*:\s*false/.test(body)) return { kind: 'no_whatsapp', message: 'Нет WhatsApp' };
  // Прочее (сеть, 5xx, таймаут, непонятный ответ) — временная ошибка: сообщение вернётся в очередь.
  return { kind: 'error', message: `Ошибка Evolution ${status}: ${text}` };
}

async function call(cfg: EvolutionConfig, path: string, payload: unknown): Promise<{ status: number; body: string }> {
  const f = cfg.fetch ?? (fetch as unknown as FetchLike);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs ?? 30_000);
  try {
    const r = await f(cfg.url.replace(/\/+$/, '') + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: cfg.apiKey },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    return { status: r.status, body: await r.text() };
  } finally {
    clearTimeout(timer);
  }
}

/** Сначала проверка «есть ли WhatsApp у номера», потом отправка текста. */
export async function sendWhatsApp(
  instance: string,
  toE164: string,
  text: string,
  cfg: EvolutionConfig = evolutionConfig(),
): Promise<SendResult> {
  const number = toE164.replace(/\D/g, '');
  const inst = encodeURIComponent(instance);
  try {
    const check = await call(cfg, `/chat/whatsappNumbers/${inst}`, { numbers: [number] });
    if (check.status < 200 || check.status >= 300) return { ok: false, ...classifyEvolutionError(check.status, check.body) };
    let list: unknown;
    try {
      list = JSON.parse(check.body);
    } catch {
      return { ok: false, kind: 'error', message: 'Evolution: непонятный ответ проверки номера' };
    }
    const entry = Array.isArray(list) ? (list[0] as { exists?: unknown } | undefined) : undefined;
    if (!entry || entry.exists !== true) return { ok: false, kind: 'no_whatsapp', message: 'Нет WhatsApp' };

    const sent = await call(cfg, `/message/sendText/${inst}`, { number, text });
    if (sent.status < 200 || sent.status >= 300) return { ok: false, ...classifyEvolutionError(sent.status, sent.body) };
    let id: string | null = null;
    try {
      id = (JSON.parse(sent.body) as { key?: { id?: string } })?.key?.id ?? null;
    } catch {
      /* id не обязателен */
    }
    return { ok: true, id };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, kind: 'error', message: `Evolution недоступен: ${msg.slice(0, 200)}` };
  }
}
