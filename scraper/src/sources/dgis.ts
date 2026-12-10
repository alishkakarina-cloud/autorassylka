import { chromium, type Page, type Response } from 'playwright';
import type { RawPlace } from '../types';
import { browserLimiter } from '../limiter';
import { classifyByid, createSkipTracker } from './dgis-parse';

// v1: только известные города. Поиск города через строку поиска сайта — не реализован.
const CITY_SLUGS: Record<string, string> = {
  bishkek: 'bishkek', 'бишкек': 'bishkek',
  osh: 'osh', 'ош': 'osh',
  almaty: 'almaty', 'алматы': 'almaty',
  astana: 'astana', 'астана': 'astana',
  shymkent: 'shymkent', 'шымкент': 'shymkent',
  karaganda: 'karaganda', 'караганда': 'karaganda',
};

export function resolveDgisCity(city: string): string {
  const slug = CITY_SLUGS[city.trim().toLowerCase().replace(/ё/g, 'е')];
  if (!slug) throw new Error('2ГИС: город не найден');
  return slug;
}

export interface DgisSearchOpts {
  niche: string;
  city: string;
  country: 'KG' | 'KZ';
  limit: number;
  shouldStop: () => Promise<boolean>;
  /** Сколько мест собрано на данный момент (для живого счётчика). */
  onProgress?: (n: number) => void;
  /** Отладка: сырой JSON каждого ответа карточки (items/byid). */
  onRaw?: (json: unknown) => void;
}

const BLOCKED_MSG = '2ГИС: доступ временно ограничен';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const isByid = (r: Response) => /catalog\.api\.2gis\.[a-z]+\/3\.0\/items\/byid/.test(r.url());
const isList = (r: Response) => /catalog\.api\.2gis\.[a-z]+\/3\.0\/items\?/.test(r.url());

async function looksBlocked(page: Page): Promise<boolean> {
  if (/captcha|antibot|blocked/i.test(page.url())) return true;
  const title = await page.title().catch(() => '');
  if (/captcha|капч|доступ ограничен/i.test(title)) return true;
  return (await page.locator('iframe[src*="captcha"], [class*="captcha" i], form[action*="captcha"]').count()) > 0;
}

async function waitHydrated(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
}

/** Ссылки на карточки фирм в текущей выдаче: firmId → href (по одной на фирму). */
async function firmLinks(page: Page, slug: string): Promise<string[]> {
  const hrefs = await page.$$eval(`a[href^="/${slug}/firm/"]`, (as) => as.map((a) => a.getAttribute('href') ?? ''));
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const h of hrefs) {
    const m = h.match(/\/firm\/(\d+)/);
    if (m && !seen.has(m[1])) {
      seen.add(m[1]);
      ids.push(m[1]);
    }
  }
  return ids;
}

export async function searchDgis(opts: DgisSearchOpts): Promise<RawPlace[]> {
  const slug = resolveDgisCity(opts.city);
  // Вся браузерная сессия (запуск → закрытие) — под общим лимитом.
  return browserLimiter(() => runSession(opts, slug));
}

async function runSession(opts: DgisSearchOpts, slug: string): Promise<RawPlace[]> {
  const domain = opts.country === 'KZ' ? '2gis.kz' : '2gis.kg';
  const found = new Map<string, RawPlace>();
  const skips = createSkipTracker(5);
  let blocked = false;

  const browser = await chromium.launch({ headless: true });
  try {
    const major = browser.version().split('.')[0];
    const ctx = await browser.newContext({
      locale: 'ru-RU',
      viewport: { width: 1366, height: 860 },
      // Сайт считает «устаревшим» headless-UA — отдаём обычный UA той же версии Chrome.
      userAgent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`,
    });
    const page = await ctx.newPage();
    page.on('response', (r) => {
      // 403/429 от самого сайта или каталожного API — признак блокировки.
      if ((r.status() === 403 || r.status() === 429) && /^https:\/\/(2gis\.[a-z]+|catalog\.api\.2gis\.[a-z]+)\//.test(r.url())) {
        blocked = true;
      }
    });
    const assertNotBlocked = async () => {
      if (blocked || (await looksBlocked(page))) throw new Error(BLOCKED_MSG);
    };

    const url = `https://${domain}/${slug}/search/${encodeURIComponent(opts.niche)}`;
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    const goSite = page.getByText('Перейти на сайт', { exact: true });
    if (await goSite.count()) await goSite.click().catch(() => {});

    const hasList = await page
      .waitForSelector(`a[href^="/${slug}/firm/"]`, { timeout: 20_000 })
      .then(() => true)
      .catch(() => false);
    await assertNotBlocked();
    if (!hasList) return [];
    let listUrl = page.url();
    // Ссылки в выдаче приходят с сервера раньше, чем оживает сам сайт. Клик до этого
    // уводит на отдельную страницу фирмы (без items/byid) — ждём, пока сеть успокоится.
    await waitHydrated(page);

    /** Клик по карточке → ответ items/byid (одна повторная попытка). */
    const openCard = async (id: string): Promise<Response | null> => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const link = page.locator(`a[href^="/${slug}/firm/${id}"]`).first();
        const resp = page.waitForResponse(isByid, { timeout: 10_000 }).catch(() => null);
        await link.scrollIntoViewIfNeeded().catch(() => {});
        await link.click({ timeout: 5_000 }).catch(() => {});
        const got = await resp;
        if (got) return got;
        await assertNotBlocked();
        // Клик всё же ушёл со страницы выдачи — возвращаемся к списку и пробуем ещё раз.
        if (!page.url().includes('/search/')) {
          await page.goto(listUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => {});
          await page.waitForSelector(`a[href^="/${slug}/firm/"]`, { timeout: 20_000 }).catch(() => {});
          await waitHydrated(page);
          await assertNotBlocked();
        }
      }
      return null;
    };

    let pageNo = 1;
    collect: while (true) {
      for (const id of await firmLinks(page, slug)) {
        if (found.size >= opts.limit || (await opts.shouldStop())) break collect;
        if (found.has(id)) continue;
        const resp = await openCard(id);
        if (!resp) {
          skips.fail();
        } else {
          const text = await resp.text().catch(() => '');
          const out = classifyByid(resp.status(), text, domain);
          if (out.kind === 'blocked') throw new Error(BLOCKED_MSG);
          if (out.kind === 'skip') skips.fail();
          else {
            skips.ok();
            if (opts.onRaw) opts.onRaw(JSON.parse(text));
            for (const p of out.places) if (!found.has(p.sourceId)) found.set(p.sourceId, p);
            opts.onProgress?.(found.size);
          }
        }
        if (blocked) throw new Error(BLOCKED_MSG);
        await sleep(rand(700, 1600));
      }
      if (found.size >= opts.limit || (await opts.shouldStop())) break;

      const next = page.locator(`a[href$="/page/${pageNo + 1}"]`).first();
      if (!(await next.count())) break;
      await sleep(rand(1500, 4000));
      const listResp = page.waitForResponse(isList, { timeout: 15_000 }).catch(() => null);
      await next.click();
      const lr = await listResp;
      await assertNotBlocked();
      if (!lr) break;
      // Дать списку перерисоваться.
      await page.waitForURL(new RegExp(`/page/${pageNo + 1}`), { timeout: 10_000 }).catch(() => {});
      await sleep(800);
      pageNo++;
      listUrl = page.url();
    }
    if (skips.skipped) console.warn(`2ГИС: пропущено карточек: ${skips.skipped}`);
    return [...found.values()].slice(0, opts.limit);
  } finally {
    await browser.close();
  }
}
