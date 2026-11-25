import { chromium, type Page } from 'playwright';
import type { RawPlace } from '../types';
import { browserLimiter } from '../limiter';
import { createSkipTracker } from './dgis-parse';
import {
  GOOGLE_PARSE_ERROR,
  isGoogleBlocked,
  parseGoogleList,
  parseGooglePlace,
  placeIdFromUrl,
  type GoogleListItem,
} from './google-parse';

export interface GoogleSearchOpts {
  niche: string;
  city: string;
  /** ISO2, любая страна: уходит в gl= (региональная подсказка). Город — текстом в запросе. */
  country: string;
  limit: number;
  shouldStop: () => Promise<boolean>;
  /** Отладка/фикстуры: HTML ленты и HTML панели каждого места (+ её URL). */
  onRaw?: (kind: 'list' | 'place', html: string, url: string) => void;
}

const BLOCKED_MSG = 'Google Карты: доступ временно ограничен';
const CONSENT_MSG = 'Google Карты: не удалось пройти страницу согласия';
const FEED = 'div[role="feed"]';
const END_RE = /Больше результатов нет|просмотрели все|reached the end of the list/i;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const safeDecode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

export function googleSearchUrl(niche: string, city: string, country: string): string {
  const q = encodeURIComponent(`${niche.trim()} ${city.trim()}`);
  return `https://www.google.com/maps/search/${q}?hl=ru&gl=${country.toLowerCase()}`;
}

export async function searchGoogle(opts: GoogleSearchOpts): Promise<RawPlace[]> {
  // Вся браузерная сессия (запуск → закрытие) — под общим лимитом.
  return browserLimiter(() => runSession(opts));
}

async function assertNotBlocked(page: Page) {
  const html = await page.content().catch(() => '');
  if (isGoogleBlocked(page.url(), html)) throw new Error(BLOCKED_MSG);
}

/** consent.google.com: «Отклонить все» → обратно на карты. */
async function passConsent(page: Page) {
  if (!/consent\.google\./.test(page.url())) return;
  const btn = page.getByRole('button', { name: /Отклонить все|Reject all/i }).first();
  const alt = page.locator('form[action*="consent"] button, form[action*="consent"] input[type=submit]').filter({ hasText: /Отклонить|Reject/i }).first();
  const target = (await btn.count()) ? btn : alt;
  if (!(await target.count())) throw new Error(CONSENT_MSG);
  await target.click({ timeout: 10_000 }).catch(() => {});
  const ok = await page
    .waitForURL((u) => /google\.[a-z.]+\/maps/.test(u.toString()) && !/consent\./.test(u.host), { timeout: 20_000 })
    .then(() => true)
    .catch(() => false);
  if (!ok) throw new Error(CONSENT_MSG);
}

/** HTML панели открытого места (без левой ленты), иначе вся страница. */
async function placePanelHtml(page: Page): Promise<string> {
  const html = await page
    .$$eval('div[role="main"]', (els) => {
      const panels = els.filter((e) => !e.querySelector('[role="feed"]') && e.querySelector('h1'));
      return panels.length ? panels[panels.length - 1].outerHTML : '';
    })
    .catch(() => '');
  return html || page.content();
}

/** Прокрутка ленты до `limit` карточек или до конца выдачи. */
async function scrollFeed(page: Page, limit: number, shouldStop: () => Promise<boolean>) {
  const feed = page.locator(FEED).first();
  let last = -1;
  let still = 0;
  for (let i = 0; i < 60; i++) {
    const n = await page.locator(`${FEED} a[href*="/maps/place/"]`).count();
    if (n >= limit || (await shouldStop())) return;
    const text = await feed.innerText().catch(() => '');
    if (END_RE.test(text)) return;
    still = n === last ? still + 1 : 0;
    if (still >= 4) return; // лента не растёт — конец
    last = n;
    await feed.evaluate((el) => el.scrollBy(0, el.scrollHeight)).catch(() => {});
    await sleep(rand(1200, 2200));
    await assertNotBlocked(page);
  }
}

async function runSession(opts: GoogleSearchOpts): Promise<RawPlace[]> {
  const found = new Map<string, RawPlace>();
  const skips = createSkipTracker(5, GOOGLE_PARSE_ERROR);

  const browser = await chromium.launch({ headless: true });
  try {
    const major = browser.version().split('.')[0];
    const ctx = await browser.newContext({
      locale: 'ru-RU',
      viewport: { width: 1366, height: 860 },
      userAgent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`,
    });
    const page = await ctx.newPage();

    await page.goto(googleSearchUrl(opts.niche, opts.city, opts.country), { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await assertNotBlocked(page);
    await passConsent(page);

    const state = await Promise.race([
      page.waitForSelector(`${FEED} a[href*="/maps/place/"]`, { timeout: 25_000 }).then(() => 'list' as const),
      page.waitForSelector('[data-item-id="address"], [data-item-id^="phone:tel:"]', { timeout: 25_000 }).then(() => 'place' as const),
    ]).catch(() => 'none' as const);
    await assertNotBlocked(page);
    if (/consent\.google\./.test(page.url())) throw new Error(CONSENT_MSG);

    // Единственный результат: Google сразу открывает панель места.
    if (state === 'place') {
      await sleep(800);
      const html = await placePanelHtml(page);
      opts.onRaw?.('place', html, page.url());
      const p = parseGooglePlace(html, page.url());
      const id = p.sourceId;
      if (!id || !p.name) return [];
      return [{ ...p, source: 'google', sourceId: id, url: page.url().replace(/\?.*$/, ''), name: p.name, city: opts.city, phones: p.phones ?? [] }];
    }
    if (state === 'none') return [];

    await scrollFeed(page, opts.limit, opts.shouldStop);
    const feedHtml = await page.locator(FEED).first().evaluate((el) => el.outerHTML);
    opts.onRaw?.('list', feedHtml, page.url());
    const items: GoogleListItem[] = parseGoogleList(feedHtml).slice(0, opts.limit);

    for (const item of items) {
      if (found.size >= opts.limit || (await opts.shouldStop())) break;
      if (found.has(item.placeId)) continue;
      const detail = await openPlace(page, item);
      if (!detail) {
        skips.fail();
        await assertNotBlocked(page);
      } else {
        skips.ok();
        opts.onRaw?.('place', detail.html, detail.url);
        const p = parseGooglePlace(detail.html, detail.url);
        found.set(item.placeId, {
          source: 'google',
          sourceId: item.placeId,
          url: item.url,
          name: item.name,
          category: p.category ?? item.category,
          address: p.address,
          city: opts.city,
          lat: p.lat,
          lng: p.lng,
          phones: p.phones ?? [],
          website: p.website,
          rating: item.rating ?? p.rating,
          reviewsCount: item.reviewsCount ?? p.reviewsCount,
        });
      }
      await sleep(rand(1500, 4000));
    }
    if (skips.skipped) console.warn(`Google Карты: пропущено мест: ${skips.skipped}`);
    return [...found.values()].slice(0, opts.limit);
  } finally {
    await browser.close();
  }
}

/** Клик по карточке в ленте (та же вкладка) → панель места. Одна повторная попытка. */
async function openPlace(page: Page, item: GoogleListItem): Promise<{ html: string; url: string } | null> {
  const link = page.locator(`${FEED} a[href*="${item.placeId}"]`).first();
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!(await link.count())) return null;
    await link.scrollIntoViewIfNeeded().catch(() => {});
    // Поверх ссылки лежит разметка карточки — кликаем саму ссылку из JS.
    await link.evaluate((a) => (a as HTMLElement).click()).catch(() => {});
    const ok = await page
      .waitForURL((u) => placeIdFromUrl(safeDecode(u.toString())) === item.placeId, { timeout: 10_000 })
      .then(() => true)
      .catch(() => false);
    if (!ok) {
      await assertNotBlocked(page);
      continue;
    }
    // Дождаться, что панель перерисована под это место (заголовок = имя карточки).
    await page
      .waitForFunction(
        (name) => [...document.querySelectorAll('div[role="main"] h1')].some((h) => h.textContent?.trim() === name),
        item.name,
        { timeout: 8_000 },
      )
      .catch(() => {});
    await sleep(rand(500, 900));
    return { html: await placePanelHtml(page), url: page.url() };
  }
  return null;
}
