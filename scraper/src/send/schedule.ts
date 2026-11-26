const TZ: Record<string, string> = {
  KG: 'Asia/Bishkek',
  KZ: 'Asia/Almaty',
  RU: 'Europe/Moscow',
  UZ: 'Asia/Tashkent',
  AE: 'Asia/Dubai',
  TR: 'Europe/Istanbul',
  US: 'America/New_York',
  DE: 'Europe/Berlin',
};

export function timezoneFor(country: string): string {
  return TZ[country.trim().toUpperCase()] ?? 'UTC';
}

const WEEKDAY: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

// days: 1=пн … 7=вс; окно [hour_from, hour_to) по местному времени страны кампании.
export function inSendWindow(
  now: Date,
  c: { country: string; days: number[]; hour_from: number; hour_to: number },
): boolean {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezoneFor(c.country),
    weekday: 'short',
    hour: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(now);
  const wd = WEEKDAY[parts.find((p) => p.type === 'weekday')!.value];
  const hour = Number(parts.find((p) => p.type === 'hour')!.value) % 24;
  return c.days.includes(wd) && hour >= c.hour_from && hour < c.hour_to;
}

export function nextDelaySeconds(min: number, max: number, rnd: () => number): number {
  return min + Math.floor(rnd() * (max - min + 1));
}
