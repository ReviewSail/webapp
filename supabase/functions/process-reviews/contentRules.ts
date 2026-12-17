/**
 * What a host's own words may hold, and where the review button may lead.
 * Anyone can sign up and write to guests, so their wording, property name and
 * guests' names carry no web address, email address or phone number: ReviewSail
 * adds every link itself. Pure, and used by Settings as well as the sender.
 *
 * The database enforces the same rules (public.has_contact_details and
 * public.has_review_link). Keep the twins in step: src/lib/contentRuleCases.ts
 * is tested against both.
 */

/** Characters that show nothing, so they can't be used to break up an address. */
const INVISIBLE = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff]/g;
const FILLED_IN = /{(?:firstName|lastName|locationName|question|reviewLink|stopLink)}/g;

// A dot straight between two words is read as a web address by phones.
const ADDRESS = /:\/\/|https?:|[^\s.]\.(?:[a-z\u00c0-\u024f\u0370-\u1fff\u3040-\ud7ff]){2,}|[^\s@]@[^\s@]|\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/i;
const PHONE = /(?:\d[\s().+/\u2010-\u2015-]*){7,}/;

// Ordinary writing that looks like one of the two: "t.ex.", dates, and times with dots.
const T_EX = /(?<![a-z0-9])t\.ex(?![a-z0-9])/gi;
const ISO_DATE = /(?<!\d)20\d\d-[01]\d-[0-3]\d(?!\d)/g;
const DATE = /(?<!\d)[0-3]?\d([./-])[01]?\d\1 ?20\d\d(?!\d)/g;
const TIMES = /(?<![\d.])(?:[01]?\d|2[0-3])\.[0-5]\d ?[-\u2013] ?(?:[01]?\d|2[0-3])\.[0-5]\d(?!\d|\.\d)/g;

const found = (text: string): boolean => {
  const words = text.replace(T_EX, 'tex');
  return ADDRESS.test(words)
    || PHONE.test(words.replace(ISO_DATE, 'date').replace(DATE, 'date').replace(TIMES, 'time'));
};

/** A web address, email address or phone number, also one split by a detail ReviewSail fills in. */
export const hasContactDetails = (text: string | null | undefined): boolean => {
  const plain = (text || '').normalize('NFKC').replace(INVISIBLE, '').replace(/\u3002/g, '.');
  return found(plain.replace(FILLED_IN, '')) || found(plain.replace(FILLED_IN, 'xx'));
};

// Google's own addresses in the countries hosts are likely to copy a link from.
const DOMAIN = 'google\\.(?:com|se|no|dk|fi|is|de|nl|be|fr|es|pt|it|at|ch|ie|pl|cz|ee|lv|lt|gr|hr|ca|co\\.uk|co\\.nz|com\\.au)';
// Not /maps/d/: those maps hold whatever text and links their maker wrote.
const MAPS = 'maps(?:/(?!d(?:[/?#]|$)|%)[^?#]*)?';
const GOOGLE_PAGE = new RegExp(`^https://(?:g\\.page/[^?#]+|maps\\.app\\.goo\\.gl/[^?#]+|goo\\.gl/maps/[^?#]+|g\\.co/kgs/[^?#]+`
  + `|search\\.google\\.com/local/[^?#]+|maps\\.${DOMAIN}(?:/(?:${MAPS})?)?`
  + `|(?:www\\.)?${DOMAIN}/(?:${MAPS}|local/[^?#]+|search))(?:[?#].*)?$`, 'i');
// Ways out of those pages to another site: a path that climbs, and "I'm feeling lucky".
const WAY_OUT = /[\s\\\u00a0\u1680\u2000-\u200f\u2028-\u202f\u205f-\u206f\u3000\ufeff]|^[^?#]*(?:\.\.|%2e|%5c)|[?&](?:[^=&#]*%|btni)/i;

/** The review link guests are sent to, or nothing when it isn't a Google review or Maps page. */
export const googleReviewUrl = (raw: string | null | undefined): string | undefined => {
  const link = (raw || '').trim();
  return GOOGLE_PAGE.test(link) && !WAY_OUT.test(link) ? new URL(link).href : undefined;
};

/** Longer than this is a message typed into the name field, not a name. */
const LONGEST_NAME = 40;

/** The guest's names as messages use them: both left out when they hold contact details. */
export const greetingNames = (guest: { first_name?: string | null; last_name?: string | null } | null | undefined):
  { firstName: string; lastName: string } => {
  const firstName = (guest?.first_name || '').trim().replace(/\s+/g, ' ');
  const lastName = (guest?.last_name || '').trim().replace(/\s+/g, ' ');
  const isName = firstName.length <= LONGEST_NAME && lastName.length <= LONGEST_NAME
    && !hasContactDetails(`${firstName} ${lastName}`) && !hasContactDetails(firstName + lastName);
  return isName ? { firstName, lastName } : { firstName: '', lastName: '' };
};
