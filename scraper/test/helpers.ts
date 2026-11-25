import type { Place } from '../src/types';

export const place = (o: Partial<Place> = {}): Place => ({
  name: 'X', category: null, address: null, city: null, country: 'KG', lat: null, lng: null,
  phone: null, phoneIsMobile: false, email: null, website: null, websiteDomain: null, instagram: null,
  instagramFollowers: null, rating: null, reviewsCount: null, sources: ['google'], googlePlaceId: null,
  dgisId: null, sourceUrls: {}, ...o,
});
