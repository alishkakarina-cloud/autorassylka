import { chromium, type Page } from 'playwright';
import type { RawPlace } from '../types';
import { browserLimiter } from '../limiter';
import { createSkipTracker } from './dgis-parse';
import {
  GOOGLE_PARSE_ERROR,
  createEmptyPlaceTracker,
  isGoogleBlocked,
  isGoogleNoResults,
  sameContacts,
  parseGoogleList,
  parseGooglePlace,
  type GoogleListItem,
} from './google-parse';

export interface GoogleSearchOpts {
  niche: string;
  city: string;
  /** ISO2, любая страна: уходит в gl= (региональная подсказка). Город — текстом в запросе. */
  country: string;
  limit: number;
  shouldStop: () => Promise<boolean>;
  /** Сколько мест собрано на данный момент (для живого счётчика). */
  onProgress?: (n: number) => void;
  /** Отладка/фикстуры: HTML ленты и HTML панели каждого места (+ её URL). */
  onRaw?: (kind: 'list' | 'place', html: string, url: string) => void;
}

const BLOCKED_MSG = 'Google Карты: доступ временно ограничен';
const CONSENT_MSG = 'Google Карты: не удалось пройти страницу согласия';
const FEED = 'div[role="feed"]';
const END_RE = /Больше результатов нет|просмотрели все|reached the end of the list/i;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rand = (a: number, b: number) => a + Math.random() * (b - a);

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

    await page
      .goto(googleSearchUrl(opts.niche, opts.city, opts.country), { waitUntil: 'domcontentloaded', timeout: 45_000 })
      .catch((e) => {
        throw new Error(`Google Карты: страница не открылась (${e instanceof Error ? e.message.split(/\r?\n/)[0] : e})`);
      });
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
    if (state === 'none') {
      // Пусто: либо Google честно ничего не нашёл, либо разметка ленты изменилась.
      const text = await page.locator('body').innerText({ timeout: 5_000 }).catch(() => '');
      if (isGoogleNoResults(text)) return [];
      throw new Error(GOOGLE_PARSE_ERROR);
    }

    await scrollFeed(page, opts.limit, opts.shouldStop);
    let feedHtml: string;
    try {
      feedHtml = await page.locator(FEED).first().evaluate((el) => el.outerHTML, undefined, { timeout: 10_000 });
    } catch {
      throw new Error('Google Карты: не удалось прочитать ленту результатов');
    }
    opts.onRaw?.('list', feedHtml, page.url());
    const items: GoogleListItem[] = parseGoogleList(feedHtml).slice(0, opts.limit);

    const empties = createEmptyPlaceTracker(5);
    let prev: ReturnType<typeof parseGooglePlace> | undefined;
    for (const item of items) {
      if (found.size >= opts.limit || (await opts.shouldStop())) break;
      if (found.has(item.placeId)) continue;
      let detail = await openPlace(page, item);
      let p = detail ? parseGooglePlace(detail.html, detail.url) : undefined;
      // Панель с теми же телефоном и адресом, что у прошлого места, — устаревшая: одна повторная попытка.
      if (p && sameContacts(prev, p)) {
        detail = await openPlace(page, item);
        p = detail ? parseGooglePlace(detail.html, detail.url) : undefined;
        if (p && sameContacts(prev, p)) p = undefined;
      }
      if (!detail || !p) {
        skips.fail();
        await assertNotBlocked(page);
      } else {
        skips.ok();
        empties.check(p);
        prev = p;
        opts.onRaw?.('place', detail.html, detail.url);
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
        opts.onProgress?.(found.size);
      }
      await sleep(rand(1500, 4000));
    }
    if (skips.skipped) console.warn(`Google Карты: пропущено мест: ${skips.skipped}`);
    return [...found.values()].slice(0, opts.limit);
  } finally {
    await browser.close();
  }
}

const SEEN = 'data-ar-seen';

/**
 * Клик по карточке в ленте (та же вкладка) → панель места. Одна повторная попытка.
 * Google создаёт для каждого места новый узел панели (div[role=main] с aria-label = имя),
 * поэтому перед кликом помечаем все текущие панели и ждём НОВУЮ (непомеченную) панель
 * при URL с placeId этого места. Таймаут = неудачная попытка, старую панель не читаем.
 */
async function openPlace(page: Page, item: GoogleListItem): Promise<{ html: string; url: string } | null> {
  const link = page.locator(`${FEED} a[href*="${item.placeId}"]`).first();
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!(await link.count())) return null;
    await page.evaluate((seen) => document.querySelectorAll('div[role="main"]').forEach((e) => e.setAttribute(seen, '1')), SEEN);
    await link.scrollIntoViewIfNeeded().catch(() => {});
    // Поверх ссылки лежит разметка карточки — кликаем саму ссылку из JS.
    await link.evaluate((a) => (a as HTMLElement).click()).catch(() => {});
    const ok = await page
      .waitForFunction(
        ({ id, seen }) => {
          let href = location.href;
          try {
            href = decodeURIComponent(href);
          } catch {}
          if (!href.toLowerCase().includes('!1s' + id)) return false;
          return [...document.querySelectorAll('div[role="main"]')].some(
            (e) => !e.hasAttribute(seen) && !e.querySelector('[role="feed"]') && e.getAttribute('aria-label') && e.querySelector('h1'),
          );
        },
        { id: item.placeId, seen: SEEN },
        { timeout: 10_000 },
      )
      .then(() => true)
      .catch(() => false);
    if (!ok) {
      await assertNotBlocked(page);
      continue;
    }
    await sleep(rand(500, 900)); // дать дорисоваться телефону/сайту
    const html = await page
      .$$eval(
        'div[role="main"]',
        (els, seen) => {
          const fresh = els.filter((e) => !e.hasAttribute(seen) && !e.querySelector('[role="feed"]') && e.querySelector('h1'));
          return fresh.length ? fresh[fresh.length - 1].outerHTML : '';
        },
        SEEN,
      )
      .catch(() => '');
    if (html) return { html, url: page.url() };
  }
  return null;
}
