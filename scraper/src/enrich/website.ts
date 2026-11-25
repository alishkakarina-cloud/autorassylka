import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import { extractInstagram } from '../normalize';

const PLATFORM_DOMAINS = new Set([
  'wixpress.com',
  'sentry.io',
  'example.com',
  'domain.com',
  'email.com',
  'sentry-next.wixpress.com',
]);
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico|tiff?)$/i;

const MAX_BYTES = 1024 * 1024;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;
const SITE_DEADLINE_MS = 25_000;
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function isPlatformDomain(domain: string): boolean {
  for (const p of PLATFORM_DOMAINS) if (domain === p || domain.endsWith('.' + p)) return true;
  return false;
}

const LOCAL_CH = /[A-Za-z0-9._%+-]/;
const DOMAIN_CH = /[A-Za-z0-9.-]/;
const DOMAIN_RE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/;

export function extractEmails(html: string, domain: string | null): string[] {
  const text = html.replace(/&#0*64;|&commat;|%40/gi, '@').replace(/&amp;/gi, '&');
  const seen = new Set<string>();
  const out: string[] = [];
  // Линейный разбор: для каждой '@' смотрим ограниченное окно (локальная часть <= 64, домен <= 255).
  let at = text.indexOf('@');
  while (at !== -1) {
    let i = at;
    while (i > 0 && at - i < 64 && LOCAL_CH.test(text[i - 1])) i--;
    let j = at + 1;
    while (j < text.length && j - at <= 255 && DOMAIN_CH.test(text[j])) j++;
    const local = text.slice(i, at).replace(/^[._%+-]+/, '');
    const host = text.slice(at + 1, j).replace(/^[.-]+|[.-]+$/g, '').toLowerCase();
    at = text.indexOf('@', at + 1);
    if (!local || !DOMAIN_RE.test(host)) continue;
    const email = (local + '@' + host).toLowerCase();
    if (IMAGE_EXT.test(email) || IMAGE_EXT.test(local)) continue;
    if (isPlatformDomain(host) || host.includes('sentry')) continue;
    if (seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  if (!domain) return out;
  const d = domain.toLowerCase();
  const own = (e: string) => {
    const h = e.slice(e.lastIndexOf('@') + 1);
    return h === d || h.endsWith('.' + d);
  };
  return [...out.filter(own), ...out.filter((e) => !own(e))];
}

export function extractSocialLinks(html: string): { instagram: string | null } {
  for (const m of html.matchAll(/https?:\/\/(?:www\.)?instagram\.com\/[A-Za-z0-9._]+/gi)) {
    const u = extractInstagram(m[0]);
    if (u) return { instagram: u };
  }
  return { instagram: null };
}

// ---- SSRF-защита ----

function isPrivateV4(a: string): boolean {
  const [p, q] = a.split('.').map(Number);
  return (
    p === 0 ||
    p === 10 ||
    p === 127 ||
    (p === 169 && q === 254) ||
    (p === 172 && q >= 16 && q <= 31) ||
    (p === 192 && q === 168) ||
    (p === 100 && q >= 64 && q <= 127) ||
    p >= 224
  );
}

/** Разворачивает IPv6 в 8 групп по 16 бит; null если не IPv6. */
function expandV6(a: string): number[] | null {
  if (!net.isIPv6(a)) return null;
  let s = a.split('%')[0];
  const dot = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dot) {
    const [w, x, y, z] = dot[1].split('.').map(Number);
    s = s.slice(0, s.length - dot[1].length) + ((w << 8) | x).toString(16) + ':' + ((y << 8) | z).toString(16);
  }
  const [head, tail] = s.split('::');
  const h = head ? head.split(':') : [];
  const t = tail === undefined ? [] : tail ? tail.split(':') : [];
  const fill = tail === undefined ? 0 : 8 - h.length - t.length;
  const groups = [...h, ...Array(Math.max(fill, 0)).fill('0'), ...t].map((g) => parseInt(g, 16));
  return groups.length === 8 && groups.every((g) => Number.isFinite(g)) ? groups : null;
}

export function isPrivateAddress(addr: string): boolean {
  const a = addr.toLowerCase();
  if (net.isIPv4(a)) return isPrivateV4(a);
  const g = expandV6(a);
  if (!g) return true;
  // IPv4-mapped ::ffff:a.b.c.d (в любой записи) — проверяем вложенный IPv4
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return isPrivateV4(`${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`);
  }
  if (g.slice(0, 5).every((x) => x === 0)) return true; // ::, ::1, IPv4-совместимые
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return true; // NAT64
  if (g[0] === 0x2002) return true; // 6to4
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80) return true; // link-local
  if ((g[0] & 0xffc0) === 0xfec0) return true; // site-local
  return false;
}

/** Проверка URL до сети: схема и имя хоста. Бросает ошибку. */
export function assertSafeUrl(raw: string): URL {
  const u = new URL(raw);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('схема не http/https');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) {
    if (isPrivateAddress(host)) throw new Error('приватный адрес');
  } else if (!host.includes('.')) {
    throw new Error('имя хоста без точки');
  }
  return u;
}

// lookup проверяет адрес в момент соединения — защита от DNS rebinding.
const safeLookup = ((hostname: string, opts: dns.LookupOptions, cb: (...a: unknown[]) => void) => {
  dns.lookup(hostname, { ...opts, all: true }, (err, addrs) => {
    if (err) return cb(err);
    const list = addrs as dns.LookupAddress[];
    if (!list.length || list.some((x) => isPrivateAddress(x.address))) {
      return cb(new Error('адрес хоста приватный'));
    }
    if (opts.all) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
}) as unknown as net.LookupFunction;

interface Resp {
  status: number;
  location: string | null;
  body: string;
}

function getOnce(u: URL, deadline: number): Promise<Resp> {
  return new Promise((resolve, reject) => {
    const budget = Math.min(TIMEOUT_MS, deadline - Date.now());
    if (budget <= 0) return reject(new Error('общий дедлайн'));
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(
      u,
      {
        method: 'GET',
        lookup: safeLookup,
        timeout: budget,
        headers: {
          'user-agent': UA,
          accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
          'accept-language': 'ru,en;q=0.8',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const location = (res.headers.location as string | undefined) ?? null;
        const chunks: Buffer[] = [];
        let size = 0;
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve({ status, location, body: Buffer.concat(chunks).toString('utf8') });
        };
        res.on('data', (c: Buffer) => {
          size += c.length;
          chunks.push(size > MAX_BYTES ? c.subarray(0, c.length - (size - MAX_BYTES)) : c);
          if (size >= MAX_BYTES) {
            res.destroy();
            finish();
          }
        });
        res.on('end', finish);
        res.on('error', finish);
        res.on('close', finish);
      },
    );
    const timer = setTimeout(() => req.destroy(new Error('таймаут')), budget);
    req.on('timeout', () => req.destroy(new Error('таймаут')));
    req.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    req.on('close', () => clearTimeout(timer));
    req.end();
  });
}

export async function safeGet(url: string, deadline = Date.now() + SITE_DEADLINE_MS): Promise<{ finalUrl: string; body: string } | null> {
  let cur = assertSafeUrl(url);
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const r = await getOnce(cur, deadline);
    if (r.status >= 300 && r.status < 400 && r.location) {
      if (i === MAX_REDIRECTS) return null;
      cur = assertSafeUrl(new URL(r.location, cur).toString());
      continue;
    }
    if (r.status < 200 || r.status >= 300) return null;
    return { finalUrl: cur.toString(), body: r.body };
  }
  return null;
}

function findContactsLink(html: string, base: string): string | null {
  let b: URL;
  try {
    b = new URL(base);
  } catch {
    return null;
  }
  for (const m of html.matchAll(/href\s*=\s*["']([^"'#]+)["']/gi)) {
    const href = m[1].trim();
    if (!/(contacts?|kontakty|kontakt|контакт)/i.test(href)) continue;
    try {
      const u = new URL(href, b);
      if (u.hostname === b.hostname && /^https?:$/.test(u.protocol)) return u.toString();
    } catch {
      /* пропускаем */
    }
  }
  return null;
}

export async function enrichFromWebsite(url: string): Promise<{ email: string | null; instagram: string | null }> {
  const empty = { email: null, instagram: null };
  try {
    const target = /^[a-z]+:\/\//i.test(url.trim()) ? url.trim() : 'https://' + url.trim();
    const deadline = Date.now() + SITE_DEADLINE_MS;
    const home = await safeGet(target, deadline);
    if (!home) return empty;
    const host = new URL(home.finalUrl).hostname.replace(/^www\./, '');
    let email = extractEmails(home.body, host)[0] ?? null;
    let instagram = extractSocialLinks(home.body).instagram;
    if (!email) {
      const link = findContactsLink(home.body, home.finalUrl);
      if (link) {
        try {
          const page = await safeGet(link, deadline);
          if (page) {
            email = extractEmails(page.body, host)[0] ?? null;
            instagram = instagram ?? extractSocialLinks(page.body).instagram;
          }
        } catch {
          /* страница контактов недоступна — не критично */
        }
      }
    }
    return { email, instagram };
  } catch {
    return empty;
  }
}
