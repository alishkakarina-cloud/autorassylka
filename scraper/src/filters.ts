import type { Place, SearchFilters } from './types';

export function applyFilters(p: Place, f: SearchFilters): boolean {
  if (f.ratingMin !== undefined && (p.rating === null || p.rating < f.ratingMin)) return false;
  if (f.ratingMax !== undefined && (p.rating === null || p.rating > f.ratingMax)) return false;
  if (f.reviewsMin !== undefined && (p.reviewsCount === null || p.reviewsCount < f.reviewsMin)) return false;
  if (f.reviewsMax !== undefined && (p.reviewsCount === null || p.reviewsCount > f.reviewsMax)) return false;
  const ok = (want: boolean | undefined, actual: boolean) => want === undefined || want === actual;
  if (!ok(f.hasWebsite, !!p.website)) return false;
  if (!ok(f.hasPhone, !!p.phone)) return false;
  if (!ok(f.hasEmail, !!p.email)) return false;
  if (!ok(f.hasInstagram, !!p.instagram)) return false;
  if (!ok(f.hasWhatsapp, p.phoneIsMobile)) return false;
  return true;
}
