import { assessGoogleReviewUrl } from './googleReviewUrl';
import { googleMapsSearch } from './mapListings';

/**
 * Where a property's reviews can be read, for Review replies. Opened and
 * checked in a browser on 2026-12-23. Neither site takes "newest first" from a
 * link; on Google it is one tap.
 */

/** Eight bytes, lowest first, as the hexadecimal Google writes in its addresses. */
const hex = (bytes: string): string =>
  `0x${BigInt(`0x${[...bytes].reverse().map(char => char.charCodeAt(0).toString(16).padStart(2, '0')).join('')}`).toString(16)}`;

const decode = (code: string): string => {
  try { return atob(code.replace(/-/g, '+').replace(/_/g, '/')); } catch { return ''; }
};

/** The place as Google's own pages name it ("0x…:0x…"), from any link that says which it is. */
function placeIn(link: string): string | null {
  const written = /(0x[0-9a-f]{1,16})(?::|%3a)(0x[0-9a-f]{1,16})(?![0-9a-f])/i.exec(link);
  if (written) return `${written[1]}:${written[2]}`;
  const { hostname, pathname, searchParams } = new URL(link);
  // A Place ID holds both halves: 0a 12 09 <8 bytes> 11 <8 bytes>.
  const id = decode(searchParams.get('placeid') ?? searchParams.get('place_id') ?? searchParams.get('query_place_id') ?? '');
  if (id.length === 20 && id.startsWith('\x0a\x12\x09') && id[11] === '\x11') return `${hex(id.slice(3, 11))}:${hex(id.slice(12))}`;
  const cid = searchParams.get('cid') ?? '';
  if (/^\d{1,20}$/.test(cid)) return `0x0:0x${BigInt(cid).toString(16)}`;
  // Google's "Get more reviews" link: 09 <8 bytes>, then something short.
  const code = hostname === 'g.page' ? decode(/^\/r\/([\w-]+)/.exec(pathname)?.[1] ?? '') : '';
  return code.length > 8 && code[0] === '\x09' ? `0x0:${hex(code.slice(1, 9))}` : null;
}

/** The property's reviews on Google; the listing, or a search for it, when the saved link doesn't lead further. */
export function googleReviewsPage(saved: string | null | undefined, name: string): string {
  const { kind, normalized } = assessGoogleReviewUrl(saved ?? '');
  if (kind === 'empty' || kind === 'invalid') return googleMapsSearch(name);
  const place = placeIn(normalized);
  if (place) return `https://www.google.com/search?q=${encodeURIComponent(name.trim())}#lrd=${place},1,,,`;
  return kind === 'listing-link' ? normalized : googleMapsSearch(name);
}

const BOOKING_PAGE = /^(?:https?:\/\/)?(?:www\.|m\.|secure\.)?booking\.com\/hotel\/([a-z]{2})\/([a-z0-9][\w-]*)(?:\.[a-z]{2}(?:-[a-z]{2})?)?\.html(?:[?#]\S*)?$/i;

/** The property's public page as it is saved, without the language and tracking Booking.com adds. */
export function bookingPage(pasted: string): { url?: string; problem?: string } {
  const value = pasted.trim();
  if (!value) return { url: '' };
  const [, country, page] = BOOKING_PAGE.exec(value) ?? [];
  return page
    ? { url: `https://www.booking.com/hotel/${country}/${page}.html`.toLowerCase() }
    : { problem: 'Paste the address of your property’s own page. It looks like booking.com/hotel/se/your-place.html.' };
}

export const bookingReviewsPage = (page: string): string => `${page}#tab-reviews`;

type Press = { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; preventDefault(): void };

/**
 * On a computer, opens a link in a narrower window at the right of the screen,
 * so ReviewSail stays as it is. Anywhere else, and if the browser refuses, the
 * link opens a new tab by itself.
 */
export function openBeside(event: Press, url: string): void {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (!window.matchMedia?.('(min-width: 1024px) and (pointer: fine)').matches) return;
  const { availWidth, availHeight } = window.screen;
  // Chrome gives the left edge of the screen in use; others start from the main one.
  const edge = (window.screen as Screen & { availLeft?: number }).availLeft ?? 0;
  const width = Math.min(640, Math.round(availWidth * 0.45));
  const other = window.open('', '_blank', `popup,width=${width},height=${availHeight},left=${edge + availWidth - width},top=0`);
  if (!other) return;
  other.opener = null;
  other.location.replace(url);
  event.preventDefault();
}
