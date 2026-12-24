import { countryOfZone } from './propertyTime';

// Which places the maps take, as read on 2026-12-24:
//   support.google.com/business/answer/13763036 ("Ineligible businesses")
//   business.apple.com/docs/onboarding-guide/core-concepts/location-eligibility
//   wiki.openstreetmap.org/wiki/Tag:tourism%3Dchalet
// Google and Apple add guesthouses and hotels, not homes rented out on their
// own. Plenty of those homes are on Google Maps all the same, so every host
// looks theirs up first.
export const googleMapsSearch = (name: string): string => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name.trim())}`;
export const GOOGLE_MAPS_ADD = 'https://business.google.com/create';

export type MapService = { name: string; why: string; takes: string; action: string; href: string };

export const MORE_MAPS: MapService[] = [
  {
    name: 'Apple Maps', action: 'Add it to Apple Maps', href: 'https://business.apple.com/',
    why: 'It comes on every iPhone, so it’s the map many guests open first.',
    takes: 'For guesthouses and hotels.',
  },
  // OnOSM is the OpenStreetMap community's form for businesses: no account needed.
  // It posts a public note, and a volunteer puts the place on the map.
  {
    name: 'OpenStreetMap', action: 'Add it to OpenStreetMap', href: 'https://onosm.org/',
    why: 'The map behind many hiking, cycling and travel apps. No account needed.',
    takes: 'For homes too. Everyone can see the address.',
  },
];
export const MAPQUEST_URL = 'https://business.mapquest.com/';

/** MapQuest is used mostly in the US, and claiming a listing there costs money. */
export const offersMapQuest = (timezone: string): boolean => countryOfZone(timezone) === 'US';
