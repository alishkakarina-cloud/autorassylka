const DAY = 24 * 3600 * 1000;

function bishkekDay(d: Date): number {
  // en-CA даёт YYYY-MM-DD
  const s = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bishkek' }).format(d);
  const [y, m, dd] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, dd);
}

// Прогрев номера: день 1 — календарная дата первого подключения (warmup_started_at) по Бишкеку.
export function warmupLimit(warmupStartedAt: Date, dailyLimit: number, now: Date): number {
  const day = Math.max(1, Math.round((bishkekDay(now) - bishkekDay(warmupStartedAt)) / DAY) + 1);
  const stage = day <= 2 ? 10 : day <= 4 ? 20 : day <= 6 ? 35 : dailyLimit;
  return Math.min(stage, dailyLimit);
}
