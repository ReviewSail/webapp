/**
 * Where a property's guests book, as the host ticks it in setup or Settings
 * (locations.booking_sites). The app shows only what fits: a Booking.com-only
 * host never reads about Airbnb, a direct-only host gets no Booking.com step.
 * A property that hasn't said sees everything. Sending doesn't read this.
 */
export type BookingSite = 'booking_com' | 'airbnb' | 'direct' | 'other';

export const BOOKING_SITES: ReadonlyArray<{ value: BookingSite; label: string; hint?: string }> = [
  { value: 'booking_com', label: 'Booking.com' },
  { value: 'airbnb', label: 'Airbnb' },
  { value: 'direct', label: 'Direct', hint: 'Your website, phone, email or repeat guests' },
  { value: 'other', label: 'Other sites', hint: 'Expedia, VRBO and others' },
];

const KNOWN = new Set<string>(BOOKING_SITES.map(site => site.value));

/** The saved list, in the order above; null when the host hasn't said. */
export function readBookingSites(value: unknown): BookingSite[] | null {
  if (!Array.isArray(value)) return null;
  const sites = BOOKING_SITES.map(site => site.value).filter(site => value.includes(site));
  return sites.length ? sites : null;
}

/** Whether to show what belongs to a site. Not answered means everything shows. */
export const takesSite = (sites: readonly BookingSite[] | null | undefined, site: BookingSite): boolean =>
  !sites?.length || sites.includes(site);

/** Every guest books on Airbnb, so ReviewSail has nobody to message. */
export const onlyAirbnb = (sites: readonly BookingSite[] | null | undefined): boolean =>
  sites?.length === 1 && sites[0] === 'airbnb';

/** Turns a site on or off, keeping the order above; none left means not answered. */
export function toggleSite(sites: readonly BookingSite[] | null | undefined, site: BookingSite, on: boolean): BookingSite[] | null {
  const next = new Set<string>((sites ?? []).filter(each => KNOWN.has(each)));
  if (on) next.add(site); else next.delete(site);
  return readBookingSites([...next]);
}

/** One string per answer, so an unsaved change can be compared. */
export const bookingSitesKey = (sites: readonly BookingSite[] | null | undefined): string => (readBookingSites(sites) ?? []).join(',');
