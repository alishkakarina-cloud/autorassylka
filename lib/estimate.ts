// Оценка «за сколько дней уйдёт рассылка».

/** Ступени прогрева номера (сообщений в день), каждая по 2 дня. */
export const WARMUP_STAGES = [10, 20, 35, 50] as const;
const DEFAULT_LIMIT = 10;

export type NumberInfo = {
  /** Сколько номер может отправить сегодня (account_stats.limit_today); нет данных — 10. */
  limitToday?: number | null;
};

/** Следующая ступень прогрева после текущего лимита (или тот же лимит, если выше последней). */
function nextStage(limit: number): number {
  return WARMUP_STAGES.find((s) => s > limit) ?? limit;
}

/**
 * Сколько рабочих (отправочных) дней понадобится, чтобы разослать recipients сообщений.
 * Номера «разогреваются»: лимит растёт на следующую ступень каждые 2 дня, пока не дойдёт до 50.
 * dayCap — общий дневной лимит тарифа (необязательно). 0, если слать некому или нечем.
 */
export function estimateDays(recipients: number, numbers: NumberInfo[], dayCap?: number | null): number {
  if (!Number.isFinite(recipients) || recipients <= 0) return 0;
  const limits = (numbers.length ? numbers : []).map((n) =>
    n.limitToday && n.limitToday > 0 ? n.limitToday : DEFAULT_LIMIT,
  );
  if (limits.length === 0) return 0;
  let left = Math.floor(recipients);
  let days = 0;
  while (left > 0 && days < 365) {
    let cap = limits.reduce((a, b) => a + b, 0);
    if (dayCap && dayCap > 0) cap = Math.min(cap, dayCap);
    left -= cap;
    days++;
    if (days % 2 === 0) for (let k = 0; k < limits.length; k++) limits[k] = nextStage(limits[k]);
  }
  return days;
}

/** «примерно за 3 рабочих дня» */
export function daysPhrase(days: number): string {
  const m10 = days % 10;
  const m100 = days % 100;
  const unit =
    m10 === 1 && m100 !== 11 ? "рабочий день" : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? "рабочих дня" : "рабочих дней";
  return days <= 1 ? "за 1 рабочий день" : `примерно за ${days} ${unit}`;
}
