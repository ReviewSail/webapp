import { encodeShortId } from './shortLink';

/** Persisted slugs are assigned once by the database, never from the current name. */
export function propertyHelpPath(locationId: string | null, slug?: string | null): string {
  if (!locationId) return '';
  if (slug && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return `/help/${slug}`;
  const code = encodeShortId(locationId);
  return code ? `/help/property/${code}` : '';
}
