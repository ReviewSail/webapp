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

const GOOGLE: MapService = {
  name: 'Google', action: 'Add it to Google', href: 'https://business.google.com/create',
  why: 'Free. Guests can review you there, and you can answer.',
};
const APPLE: MapService = {
  name: 'Apple Maps', action: 'Add it to Apple Maps', href: 'https://business.apple.com/',
  why: 'Free. Puts you on the map iPhones come with.',
};
// OnOSM is the OpenStreetMap community's form for businesses: no account needed.
// It posts a public note, and a volunteer puts the place on the map.
const OPENSTREETMAP: MapService = {
  name: 'OpenStreetMap', action: 'Add it to OpenStreetMap', href: 'https://onosm.org/',
  why: 'Free, no account needed. Many other maps and apps use it.',
};
// Claiming a listing is a paid MapQuest subscription ($12.50 a month, billed yearly).
const MAPQUEST: MapService = {
  name: 'MapQuest', action: 'Add it to MapQuest', href: 'https://business.mapquest.com/',
  why: 'Optional: about $150 a year. Do Google and Apple first.',
};

/** Where a place can be listed. MapQuest is used mostly in the US. */
export const mapServices = (kind: PlaceKind, timezone: string): MapService[] =>
  kind === 'home' ? [OPENSTREETMAP]
    : countryOfZone(timezone) === 'US' ? [GOOGLE, APPLE, OPENSTREETMAP, MAPQUEST] : [GOOGLE, APPLE, OPENSTREETMAP];
