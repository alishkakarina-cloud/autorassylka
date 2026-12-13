import { chromium, type Browser } from 'playwright';

const MAX_PER_CARD = 3000;
const SOURCES: { key: string; label: string; host: RegExp }[] = [
  { key: '2gis', label: '2ГИС', host: /^https:\/\/(www\.)?2gis\.[a-z]+\//i },
  { key: 'google', label: 'Google Карты', host: /^https:\/\/(www\.)?google\.[a-z.]+\/maps\//i },
];
const BLOCKED = /не робот|captcha|unusual traffic|необычный трафик|подтвердите, что вы/i;

/** Открывает страницу и отдаёт её видимый текст (или null). */
export type OpenPage = (url: string) => Promise<string | null>;

/**
 * Текст карточек компании в 2ГИС и Google Картах: рубрики, описание, филиалы, отзывы.
 * Разбирать его не пытаемся — это делает ИИ. Капча или ошибка — карточку пропускаем.
 */
export async function collectMapsText(urls: Record<string, string> | null | undefined, open: OpenPage): Promise<string> {
  const parts: string[] = [];
  for (const s of SOURCES) {
    const u = urls?.[s.key];
    if (!u || !s.host.test(u)) continue;
    const text = await open(u).catch(() => null);
    if (!text || BLOCKED.test(text)) continue;
    parts.push(`${s.label}:\n${text.replace(/\s+/g, ' ').trim().slice(0, MAX_PER_CARD)}`);
  }
  return parts.join('\n\n');
}

/** Один браузер на всё фоновое изучение; страница на каждую карточку. */
export function createMapsBrowser(): { open: OpenPage; close(): Promise<void> } {
  let browser: Promise<Browser> | null = null;
  return {
    async open(url) {
      browser ??= chromium.launch({ headless: true });
      const ctx = await (await browser).newContext({ locale: 'ru-RU', viewport: { width: 1280, height: 900 } });
      try {
        const page = await ctx.newPage();
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
        return await page.evaluate(() => document.body?.innerText ?? '');
      } finally {
        await ctx.close().catch(() => {});
      }
    },
    async close() {
      if (browser) await (await browser).close().catch(() => {});
      browser = null;
    },
  };
}
