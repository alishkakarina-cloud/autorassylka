import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max';
import type { Place, RawPlace } from './types';

export function normalizePhone(raw: string, country: string): { e164: string; isMobile: boolean } | null {
  if (!raw) return null;
  const s = raw.trim();
  const digits = s.replace(/\D/g, '');
  if (!digits) return null;
  let p = parsePhoneNumberFromString(s, country as CountryCode);
  if ((!p || !p.isValid()) && !s.startsWith('+') && digits.length >= 10) {
    const p2 = parsePhoneNumberFromString('+' + digits);
    if (p2 && p2.isValid()) p = p2;
  }
  // Не строго «valid»: городские номера в выдаче карт бывают нестандартной длины/кода — достаточно «возможного» номера.
  if (!p) return null;
  const t = p.getType();
  if (!p.isValid() && !(p.isPossible() && t !== undefined)) return null;
  return { e164: p.number, isMobile: t === 'MOBILE' || t === 'FIXED_LINE_OR_MOBILE' };
}

const BLOCKED = /(^|\.)(instagram\.com|facebook\.com|fb\.com|wa\.me|whatsapp\.com|t\.me|vk\.com|2gis\.[a-z.]+|google\.[a-z.]+|goo\.gl)$/;

export function normalizeDomain(url: string): string | null {
  if (!url) return null;
  let u = url.trim();
  if (!/^[a-z]+:\/\//i.test(u)) u = 'https://' + u;
  let host: string;
  try {
    host = new URL(u).hostname.toLowerCase();
  } catch {
    return null;
  }
  host = host.replace(/^www\./, '');
  if (!host.includes('.')) return null;
  if (BLOCKED.test(host)) return null;
  return host;
}

const IG_RESERVED = new Set(['p', 'reel', 'reels', 'explore', 'stories', 'tv', 'accounts', 'direct', 'about']);

export function extractInstagram(urlOrText: string): string | null {
  if (!urlOrText) return null;
  const m = urlOrText.match(/instagram\.com\/([A-Za-z0-9._]+)/i);
  if (!m) return null;
  const user = m[1];
  if (IG_RESERVED.has(user.toLowerCase())) return null;
  return user;
}

export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/(^|[^\p{L}\p{N}])(ооо|ип|тоо|оао|зао|осоо|llc|ooo)(?=[^\p{L}\p{N}]|$)/gu, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function toPlace(raw: RawPlace, country: string): Place {
  let phone: string | null = null;
  let phoneIsMobile = false;
  for (const r of raw.phones ?? []) {
    const n = normalizePhone(r, country);
    if (!n) continue;
    if (!phone || (n.isMobile && !phoneIsMobile)) {
      phone = n.e164;
      phoneIsMobile = n.isMobile;
    }
    if (phoneIsMobile) break;
  }
  const websiteDomain = raw.website ? normalizeDomain(raw.website) : null;
  let instagram: string | null = null;
  if (raw.instagram) {
    instagram = extractInstagram(raw.instagram) ?? (/^[A-Za-z0-9._]+$/.test(raw.instagram) ? raw.instagram : null);
  }
  if (!instagram && raw.website) instagram = extractInstagram(raw.website);
  return {
    name: raw.name,
    category: raw.category ?? null,
    address: raw.address ?? null,
    city: raw.city ?? null,
    country,
    lat: raw.lat ?? null,
    lng: raw.lng ?? null,
    phone,
    phoneIsMobile,
    email: raw.email ?? null,
    website: websiteDomain ? (raw.website ?? null) : null,
    websiteDomain,
    instagram,
    instagramFollowers: null,
    rating: raw.rating ?? null,
    reviewsCount: raw.reviewsCount ?? null,
    sources: [raw.source],
    googlePlaceId: raw.source === 'google' ? raw.sourceId : null,
    dgisId: raw.source === '2gis' ? raw.sourceId : null,
    sourceUrls: { [raw.source]: raw.url },
  };
}
