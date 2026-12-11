/**
 * The links in guest messages. Pure, so Vitest covers it.
 *
 * Each page a guest can open has its own random 10-character code, kept in
 * public.guest_links (made by guest_link_codes). A text links to the short
 * root-domain address, written without https:// (phones still make it
 * tappable); reviewsail.com forwards /r/ to the app. An email keeps the app's
 * own address, the one hosts approve in Booking.com, with the same code.
 *
 *   text   reviewsail.com/r/K7pQ2xMa9Z               27 characters
 *   email  https://app.reviewsail.com/r/K7pQ2xMa9Z
 *
 * Without a code (the database not reached, or not yet updated) every link is
 * the one sent before short codes, so sending never depends on them.
 */

export type GuestPage = 'review' | 'google' | 'stop' | 'help' | 'reviewed';

/** Letters and digits without look-alikes. The same rule as the guest_links table. */
export const GUEST_LINK_CODE = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz]{10}$/;

/**
 * The 22-character code links carried before: the request id's 16 bytes in
 * base64url. Mirrors encodeRequestId in src/lib/shortLink.ts, which the app
 * still uses to open these links.
 */
export const legacyCode = (uuid: string): string | null => {
  const hex = uuid.replace(/-/g, '');
  if (!/^[0-9a-f]{32}$/i.test(hex)) return null;
  let binary = '';
  for (let i = 0; i < 32; i += 2) {
    binary += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/**
 * Where a text's link points, without https://. The live app's links go
 * through the root domain, whose /r/ forwards to it (a daily check in
 * .github/workflows/guest-link-forward.yml watches that). Any other app
 * address, a preview say, is used as it is.
 */
export const textLinkHost = (appUrl: string): string => {
  const host = appUrl.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  return host === 'app.reviewsail.com' ? 'reviewsail.com' : host;
};

/** The paths links took before short codes, for a request with none. */
const oldPath = (page: GuestPage, requestId: string, channel: 'text' | 'email'): string => {
  const code = legacyCode(requestId);
  const query = `?request_id=${requestId}`;
  switch (page) {
    case 'review': return channel === 'text' && code ? `/r/${code}` : `/feedback-gate${query}`;
    case 'google': return code ? `/g/${code}` : `/feedback-gate${query}`;
    case 'stop': return channel === 'text' && code ? `/u/${code}` : `/unsubscribe${query}`;
    case 'help': return code ? `/help/stay/${code}` : `/feedback-gate${query}`;
    case 'reviewed': return `/already-reviewed${query}`;
  }
};

/**
 * One request's links. `codes` is what guest_link_codes returned, or null when
 * it could not be read; anything that is not a code falls back to the old link.
 */
export const linksFor = (appUrl: string, requestId: string, codes: unknown) => {
  const origin = appUrl.replace(/\/+$/, '');
  const stored = (page: GuestPage): string | null => {
    const code = codes && typeof codes === 'object' ? (codes as Record<string, unknown>)[page] : null;
    return typeof code === 'string' && GUEST_LINK_CODE.test(code) ? code : null;
  };
  return {
    text: (page: GuestPage): string => {
      const code = stored(page);
      return code ? `${textLinkHost(origin)}/r/${code}` : origin + oldPath(page, requestId, 'text');
    },
    email: (page: GuestPage): string => {
      const code = stored(page);
      return code ? `${origin}/r/${code}` : origin + oldPath(page, requestId, 'email');
    },
  };
};
