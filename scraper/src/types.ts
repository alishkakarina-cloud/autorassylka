export type Source = 'google' | '2gis';
export interface RawPlace {
  source: Source; sourceId: string; url: string;
  name: string; category?: string; address?: string; city?: string;
  lat?: number; lng?: number; phones: string[]; website?: string;
  email?: string; instagram?: string; rating?: number; reviewsCount?: number;
}
export interface Place {
  name: string; category: string | null; address: string | null; city: string | null;
  country: string; lat: number | null; lng: number | null;
  phone: string | null; phoneIsMobile: boolean; email: string | null;
  website: string | null; websiteDomain: string | null; instagram: string | null;
  instagramFollowers: number | null; rating: number | null; reviewsCount: number | null;
  sources: string[]; googlePlaceId: string | null; dgisId: string | null;
  sourceUrls: Record<string, string>;
}
export interface SearchFilters {
  ratingMin?: number; ratingMax?: number; reviewsMin?: number; reviewsMax?: number;
  hasWebsite?: boolean; hasPhone?: boolean; hasEmail?: boolean;
  hasInstagram?: boolean; hasWhatsapp?: boolean;
}
