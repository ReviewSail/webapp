/**
 * The rules for guest texts: which numbers can be texted, from which name, in
 * which language, at what estimated cost. Pure, so Vitest covers it.
 *
 * The SQL twins public.phone_e164 and public.can_text_number must stay in step
 * with toE164 and TEXT_COUNTRIES, or selection and sending disagree.
 */

import { hasContactDetails } from './contentRules.ts';

export type Language = 'en' | 'sv';
export type Phase = 'initial' | 'reminder' | 'midstay' | 'arrival';
export type TextKind = 'initial' | 'reminder' | 'google' | 'checkin';

/** Property timezone -> its calling code and how national numbers are written. */
const HOME_COUNTRIES: Record<string, { code: string; trunk: boolean }> = {
  'Europe/Stockholm': { code: '46', trunk: true },
  'Europe/Helsinki': { code: '358', trunk: true },
  'Europe/Berlin': { code: '49', trunk: true },
  'Europe/Amsterdam': { code: '31', trunk: true },
  'Europe/London': { code: '44', trunk: true },
  'Europe/Zurich': { code: '41', trunk: true },
  'Europe/Vienna': { code: '43', trunk: true },
  'Europe/Oslo': { code: '47', trunk: false },
  'Europe/Copenhagen': { code: '45', trunk: false },
};

/** A phone number in +<digits> form, or null when it cannot be read with certainty. */
export const toE164 = (raw: string | null | undefined, timezone: string | null | undefined): string | null => {
  const value = (raw || '').trim();
  const digits = value.replace(/\D/g, '');
  let international: string | null = null;
  if (value.startsWith('+')) international = digits;
  else if (digits.startsWith('00')) international = digits.slice(2);
  else {
    const home = HOME_COUNTRIES[timezone || ''];
    if (!home) return null;
    if (home.trunk && digits.startsWith('0') && !digits.startsWith('00')) international = home.code + digits.slice(1);
    else if (!home.trunk && digits.length === 8) international = home.code + digits;
    else return null;
  }
  return /^[1-9]\d{7,14}$/.test(international) ? `+${international}` : null;
};

/**
 * Countries where Twilio delivers from a sender name with no registration
 * ("Yes" on Twilio's Alphanumeric Sender ID list, read 2026-12-08). Rates are
 * USD per segment: Sweden from Twilio's Sweden page (Nov 2026), the rest from
 * Twilio's price list, highest carrier. Estimates only.
 */
const TEXT_COUNTRIES: Record<string, { iso: string; rate: number }> = {
  '46': { iso: 'SE', rate: 0.0646 }, '47': { iso: 'NO', rate: 0.0651 }, '45': { iso: 'DK', rate: 0.0524 },
  '358': { iso: 'FI', rate: 0.0861 }, '354': { iso: 'IS', rate: 0.0661 }, '49': { iso: 'DE', rate: 0.094 },
  '31': { iso: 'NL', rate: 0.0966 }, '352': { iso: 'LU', rate: 0.074 }, '44': { iso: 'GB', rate: 0.042 },
  '39': { iso: 'IT', rate: 0.0927 }, '351': { iso: 'PT', rate: 0.0473 }, '41': { iso: 'CH', rate: 0.0725 },
  '48': { iso: 'PL', rate: 0.0431 }, '372': { iso: 'EE', rate: 0.0958 }, '371': { iso: 'LV', rate: 0.0715 },
  '370': { iso: 'LT', rate: 0.0545 }, '30': { iso: 'GR', rate: 0.062 }, '357': { iso: 'CY', rate: 0.0864 },
  '356': { iso: 'MT', rate: 0.065 }, '385': { iso: 'HR', rate: 0.0768 }, '386': { iso: 'SI', rate: 0.1491 },
  '421': { iso: 'SK', rate: 0.0883 }, '359': { iso: 'BG', rate: 0.1234 }, '423': { iso: 'LI', rate: 0.0334 },
  '377': { iso: 'MC', rate: 0.1856 }, '298': { iso: 'FO', rate: 0.0676 }, '299': { iso: 'GL', rate: 0.041 },
  '81': { iso: 'JP', rate: 0.084 }, '380': { iso: 'UA', rate: 0.147 }, '972': { iso: 'IL', rate: 0.1485 },
  '40': { iso: 'RO', rate: 0.0737 }, '381': { iso: 'RS', rate: 0.1312 },
};

/** The country of a textable number, or null: then the guest gets email instead. */
export const textCountry = (e164: string | null | undefined): { iso: string; rate: number } | null => {
  if (!e164?.startsWith('+')) return null;
  const digits = e164.slice(1);
  // Calling codes are prefix-free, so the first match of any length is the one.
  for (const length of [3, 2, 1]) {
    const hit = TEXT_COUNTRIES[digits.slice(0, length)];
    if (hit) return hit;
  }
  return null;
};

export const guestLanguage = (e164: string | null | undefined): Language =>
  e164?.startsWith('+46') ? 'sv' : 'en';

export const isValidSenderName = (name: string | null | undefined): boolean =>
  /^[A-Za-z0-9 ]{1,11}$/.test(name || '') && /[A-Za-z]/.test(name || '') && (name || '').trim() === name;

/** The stored sender name, or one made from the property name. */
export const senderNameFor = (stored: string | null | undefined, propertyName: string | null | undefined): string => {
  if (stored && isValidSenderName(stored)) return stored;
  const plain = (propertyName || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[øØ]/g, m => (m === 'ø' ? 'o' : 'O')).replace(/[^A-Za-z0-9 ]/g, ' ');
  const words = plain.split(/\s+/).filter(Boolean);
  let name = '';
  for (const word of words) {
    const next = name ? `${name} ${word}` : word;
    if (next.length > 11) break;
    name = next;
  }
  if (!name && words.length) name = words[0].slice(0, 11);
  return isValidSenderName(name) ? name : 'Your host';
};

/** Who texts come from until ReviewSail has approved the property's own sender name. */
export const REVIEWSAIL_SENDER = 'ReviewSail';

type Approval = { sender_name?: string | null; property_name?: string | null; state?: string | null };

/**
 * The name a guest sees as the sender: the property's, once ReviewSail approved
 * exactly that name for exactly this property name. Anyone can sign up as
 * "PostNord", so nothing a host typed is used before that.
 */
export const textSender = (property: {
  name?: string | null; sms_sender_name?: string | null; sender_approvals?: Approval | Approval[] | null;
}): string => {
  const approval = Array.isArray(property.sender_approvals) ? property.sender_approvals[0] : property.sender_approvals;
  const sender = property.sms_sender_name || '';
  return approval?.state === 'approved' && approval.sender_name === sender && approval.property_name === property.name
    && isValidSenderName(sender) ? sender : REVIEWSAIL_SENDER;
};

/** Which channel to try first, then the fallback. Never both for one message. */
export const channelOrder = (phase: Phase): ('sms' | 'email')[] =>
  phase === 'reminder' ? ['email', 'sms'] : ['sms', 'email'];

const STANDARD: Record<TextKind, Record<Language, string>> = {
  initial: {
    en: 'Hi {firstName}, thanks for staying at {locationName}! How was it? {reviewLink} Stop texts via the link',
    sv: 'Hej {firstName}! Tack för att du bodde på {locationName}. Hur var det? {reviewLink} Avsluta sms via länken',
  },
  reminder: {
    en: "Hi {firstName}, we'd still love to hear how your stay at {locationName} went: {reviewLink} Stop texts via the link",
    sv: 'Hej {firstName}! Vi vill gärna höra hur din vistelse på {locationName} var: {reviewLink} Avsluta sms via länken',
  },
  google: {
    en: 'Hi {firstName}, help the next guest: review {locationName} on Google Maps: {reviewLink} Stop texts: {stopLink}',
    sv: 'Hej {firstName}! Hjälp nästa gäst: recensera {locationName} på Google Maps: {reviewLink} Avsluta sms: {stopLink}',
  },
  // Short enough for one text with a real link (reviewsail.com/r/ and a
  // 10-character code) and a long first name. The property's name is left
  // out: the sender's name already says it.
  checkin: {
    en: 'Hi {firstName}! {question} Need anything? Ask your host: {reviewLink} Stop texts via the link',
    sv: 'Hej {firstName}! {question} Behöver ni något? Fråga värden: {reviewLink} Avsluta sms via länken',
  },
};

const QUESTIONS: Record<'arrival' | 'first_night' | 'general', Record<Language, string>> = {
  arrival: { en: 'How are you settling in?', sv: 'Har ni kommit i ordning?' },
  first_night: { en: 'How was your first night?', sv: 'Hur var första natten?' },
  general: { en: 'How is your stay going?', sv: 'Hur går vistelsen?' },
};

/** Earlier standard wordings; a stored copy of one is not the owner's own text. */
const OLD_STANDARD = [
  'Hi {firstName}, thanks for staying at {locationName}! How did we do? {reviewLink} Reply STOP to opt out',
  'Hi {firstName}, still keen to hear how your stay at {locationName} went: {reviewLink} Reply STOP to opt out',
  'Hi {firstName}, help the next guest: review {locationName} on Google Maps: {reviewLink} Reply STOP to opt out',
];

export const standardText = (kind: TextKind, language: Language): string => STANDARD[kind][language];

export const isStandardText = (stored: string): boolean =>
  OLD_STANDARD.includes(stored) || Object.values(STANDARD).some(byLanguage => Object.values(byLanguage).includes(stored));

export const composeText = (text: {
  kind: TextKind;
  stored: string | null | undefined;
  language: Language;
  firstName: string;
  locationName: string;
  reviewLink: string;
  stopLink?: string;
  question?: keyof typeof QUESTIONS;
}): string => {
  const stored = (text.stored || '').trim();
  const template = stored && !isStandardText(stored) ? stored : standardText(text.kind, text.language);
  const name = text.firstName.trim() || (text.language === 'en' ? 'there' : '');
  // Function replacements, so a "$" in a name is not read as a pattern.
  return template
    .replace(/{firstName}/g, () => name)
    .replace(/{lastName}/g, () => '')
    .replace(/{locationName}/g, () => text.locationName)
    .replace(/{question}/g, () => QUESTIONS[text.question || 'general'][text.language])
    .replace(/{reviewLink}/g, () => text.reviewLink)
    .replace(/{stopLink}/g, () => text.stopLink || text.reviewLink)
    .replace(/ +([!,.])/g, '$1')
    .replace(/ {2,}/g, ' ')
    .trim();
};

/**
 * The check-in a host can reword in Settings. It holds no link: ReviewSail adds
 * the link to reach the host (a button in the email), and in a text how to stop
 * texts, so a host's wording can't drop either.
 */
export const CHECKIN_WORDING = 'Hi {firstName}! {question} Need anything? Ask your host.';

/**
 * Earlier defaults. Saving Settings stores the wording shown, so a stored copy
 * of one is not the host's own words: those guests get the standard check-in,
 * in their own language.
 */
const OLD_CHECKIN_WORDING = [
  'Hi {firstName}! {question} If you need anything at {locationName}, your host is a tap away.',
];

/** The host's own check-in wording, or null for blank or unchanged wording. */
export const ownCheckinWording = (stored: string | null | undefined): string | null => {
  const wording = (stored || '').trim();
  return wording && wording !== CHECKIN_WORDING && !OLD_CHECKIN_WORDING.includes(wording) ? wording : null;
};

/** Wording written by the host is sent as written, so its question stays in English. */
export const fillCheckin = (wording: string, guest: {
  firstName: string; locationName: string; question: keyof typeof QUESTIONS;
}): string => wording
  .replace(/{firstName}/g, () => guest.firstName.trim())
  .replace(/{locationName}/g, () => guest.locationName)
  .replace(/{question}/g, () => QUESTIONS[guest.question].en)
  .replace(/ +([!,.?])/g, '$1')
  .replace(/ {2,}/g, ' ')
  .trim();

const STOP_TEXTS: Record<Language, string> = { en: 'Stop texts via the link', sv: 'Avsluta sms via länken' };

/** A check-in text in the host's words, then the link and how to stop texts. */
export const checkinText = (text: {
  own: string; language: Language; firstName: string; locationName: string;
  question: keyof typeof QUESTIONS; link: string;
}): string => `${fillCheckin(text.own, text)} ${text.link} ${STOP_TEXTS[text.language]}`;

// GSM 03.38, mirrored from src/lib/smsSegments.ts (tests compare the two).
const GSM_BASIC = new Set([...'@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡'
  + 'ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà']);
const GSM_EXTENDED = new Set([...'^{}\\[~]|€']);

export const textSegments = (text: string): number => {
  const gsm = [...text].every(c => GSM_BASIC.has(c) || GSM_EXTENDED.has(c));
  const units = gsm ? [...text].reduce((n, c) => n + (GSM_EXTENDED.has(c) ? 2 : 1), 0) : text.length;
  if (units === 0) return 0;
  const single = gsm ? 160 : 70;
  return units <= single ? 1 : Math.ceil(units / (gsm ? 153 : 67));
};

export const estimateTextCost = (iso: string, segments: number): number | null => {
  const hit = Object.values(TEXT_COUNTRIES).find(country => country.iso === iso);
  return hit ? Math.round(hit.rate * segments * 10000) / 10000 : null;
};

/** A guest knows the property, not ReviewSail, so a text from ReviewSail says which property it is about. */
export const sayWhichProperty = (text: string, sender: string, locationName: string): string =>
  sender === REVIEWSAIL_SENDER && locationName && !text.includes(locationName) ? `${locationName}: ${text}` : text;

/** A text costs the host at most this many. */
export const MAX_SEGMENTS = 2;

/** The same words in the alphabet a text holds 160 of; one letter outside it leaves room for 70. */
const plainLetters = (text: string): string => {
  const typed = text.normalize('NFC')
    .replace(/[\u2018\u2019\u201a]/g, "'").replace(/[\u201c\u201d\u201e]/g, '"')
    .replace(/[\u2010-\u2015]/g, '-').replace(/\u2026/g, '...').replace(/\u00a0/g, ' ')
    .replace(/\u0142/g, 'l').replace(/\u0141/g, 'L');
  const inAlphabet = (c: string) => GSM_BASIC.has(c) || GSM_EXTENDED.has(c);
  return [...typed].map(c => (inAlphabet(c) ? c : [...c.normalize('NFD')].filter(inAlphabet).join('')))
    .join('').replace(/ {2,}/g, ' ').trim();
};

/**
 * What a guest is texted: the host's own wording, or the standard one when
 * theirs is too long or the names filled in would turn it into an address.
 * Null when nothing fits in two texts; the guest is then emailed.
 */
export const guestText = (text: {
  kind: TextKind;
  /** The host's own wording, if they wrote some. */
  own: string | null | undefined;
  language: Language;
  firstName: string;
  locationName: string;
  sender: string;
  reviewLink: string;
  stopLink?: string;
  question?: keyof typeof QUESTIONS;
}): string | null => {
  const question = text.question || 'general';
  const compose = (own: string | null, names: { firstName: string; locationName: string }, links: boolean): string => {
    const reviewLink = links ? text.reviewLink : '';
    const body = own && text.kind === 'checkin'
      ? checkinText({ own, language: text.language, ...names, question, link: reviewLink })
      : composeText({ ...text, ...names, stored: own, question, reviewLink, stopLink: links ? text.stopLink : '' });
    return sayWhichProperty(body, text.sender, names.locationName);
  };
  const names = { firstName: text.firstName, locationName: text.locationName };
  const plain = { firstName: plainLetters(names.firstName), locationName: plainLetters(names.locationName) };
  const own = text.own?.trim() || null;
  const attempts: [string | null, typeof names][] = [
    [own, names], [own && plainLetters(own), plain], [null, names], [null, plain],
  ];
  for (const [wording, filledIn] of attempts) {
    // Not for a property whose name would be gone.
    if (filledIn === plain && !plain.locationName) continue;
    if (wording && hasContactDetails(compose(wording, filledIn, false))) continue;
    const candidate = compose(wording, filledIn, true);
    if (textSegments(candidate) <= MAX_SEGMENTS) return candidate;
  }
  return null;
};

type Attempt = { status: string; reason?: string; recordingFailed?: boolean };

/**
 * The next channel is tried only when the last one certainly did not reach the
 * guest. "Outcome unknown", a held claim or an opt-out never lead to a second
 * message: the first may have gone, or the guest asked for none.
 */
const FALLS_THROUGH = new Set(['cannot_text_number', 'missing_destination', 'channel_disabled',
  'missing_credentials', 'provider_rejected', 'provider_unavailable', 'delivery_failed',
  // The account may not text now, or nothing fits in two texts.
  'texts_need_paid_plan', 'texts_today', 'texts_month', 'all_texts_today', 'all_texts_month', 'text_too_long']);

const fallsThrough = (outcome: Attempt): boolean =>
  !outcome.recordingFailed && outcome.status !== 'accepted'
  && (outcome.status === 'configuration_error' || FALLS_THROUGH.has(outcome.reason || ''));

/** Tries each channel in turn and stops at the first that reached, or may have reached, the guest. */
export const sendInOrder = async <O extends Attempt>(
  order: ('sms' | 'email')[],
  send: (channel: 'sms' | 'email') => Promise<O>,
): Promise<Record<'sms' | 'email', O | { status: 'skipped'; reason: 'not_needed' }>> => {
  const result = {
    sms: { status: 'skipped', reason: 'not_needed' },
    email: { status: 'skipped', reason: 'not_needed' },
  } as Record<'sms' | 'email', O | { status: 'skipped'; reason: 'not_needed' }>;
  for (const channel of order) {
    const outcome = await send(channel);
    result[channel] = outcome;
    if (!fallsThrough(outcome)) break;
  }
  return result;
};
