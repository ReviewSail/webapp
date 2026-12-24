import { countryOfZone } from './propertyTime';

/**
 * What kind of place a property is (locations.place_kind). It decides whether
 * the map services take it: Google and Apple list guesthouses and hotels, not
 * private homes. OpenStreetMap takes both. Rules read on 2026-12-24:
 *   support.google.com/business/answer/13763036 ("Ineligible businesses")
 *   business.apple.com/docs/onboarding-guide/core-concepts/location-eligibility
 *   wiki.openstreetmap.org/wiki/Tag:tourism%3Dchalet
 */
export type PlaceKind = 'home' | 'lodging';

export const readPlaceKind = (value: unknown): PlaceKind | null => value === 'home' || value === 'lodging' ? value : null;

export type MapService = { name: string; why: string; action: string; href: string };

/** Comes first: guests also review a place there, and ReviewSail helps with those reviews. */
export const GOOGLE_MAPS: MapService = {
  name: 'Google Maps', action: 'Add it to Google Maps', href: 'https://business.google.com/create',
  why: 'Guests find you, get directions and leave reviews you can answer. It’s free.',
};
export const APPLE_MAPS: MapService = {
  name: 'Apple Maps', action: 'Add it to Apple Maps', href: 'https://business.apple.com/',
  why: 'It comes on every iPhone, so it’s the map many guests open first.',
};
// OnOSM is the OpenStreetMap community's form for businesses: no account needed.
// It posts a public note, and a volunteer puts the place on the map.
export const OPENSTREETMAP: MapService = {
  name: 'OpenStreetMap', action: 'Add it to OpenStreetMap', href: 'https://onosm.org/',
  why: 'The map behind many hiking, cycling and travel apps. No account needed.',
};
export const MAPQUEST_URL = 'https://business.mapquest.com/';

/** MapQuest is used mostly in the US, and claiming a listing there costs money. */
export const offersMapQuest = (timezone: string): boolean => countryOfZone(timezone) === 'US';
