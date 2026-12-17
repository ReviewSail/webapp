/**
 * The guest emails: one button, the property's name, and quiet footer links.
 * In the invite, the words above the button stay the owner's own template.
 */

import { googleReviewUrl, hasContactDetails } from './contentRules.ts';
import { standardText } from './textRules.ts';

export const BUTTON_LABEL = 'Tell us about your stay';
/** The first email's standard wording, before a host writes their own. */
export const EMAIL_WORDING =
  "Hi {firstName}, thanks for staying at {locationName}! If you have a moment, we'd love to hear how it went: {reviewLink}";
const LINK_SLOT = '{reviewLink}';
// The reviewsail.com button blues. Mail apps without gradients get the solid one.
const BUTTON_COLOURS = 'background-color:#0071c2;'
  + 'background-image:linear-gradient(105deg,#65baf2 0%,#0071c2 65%,#004aa4 100%);'
  + 'text-shadow:0 1px 2px rgba(0,40,100,0.35)';

type InviteEmail = {
  template: string;
  firstName: string;
  lastName: string;
  locationName: string;
  reviewUrl: string;
  /** Left out where a Google invitation follows, so this email names no review. */
  alreadyReviewedUrl?: string;
  unsubscribeUrl: string;
  reminder?: boolean;
  photoUrl?: string;
};

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The public address of a property's stored photo; nothing for an unexpected path. */
export const storedPhotoUrl = (supabaseUrl: string, path?: string | null): string | undefined =>
  /^[0-9a-f-]{36}\/[a-z0-9-]+\.jpg$/.test(path || '')
    ? `${supabaseUrl.replace(/\/+$/, '')}/storage/v1/object/public/property-photos/${path}`
    : undefined;

const htmlPage = (content: string): string =>
  `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>`
  + `<body style="margin:0;padding:24px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5;color:#111827">`
  + `<div style="max-width:480px;margin:0 auto">${content}</div></body></html>`;

// A width attribute as well as a style, for mail apps that ignore one of them.
const photoBlock = (locationName: string, url?: string): string => url
  ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(`Photo of ${locationName}`)}" width="480" style="display:block;width:100%;max-width:480px;height:auto;border-radius:14px;margin:0 0 24px">`
  : '';

const buttonBlock = (url: string, label: string): string =>
  `<p style="margin:24px 0"><a href="${escapeHtml(url)}" style="display:inline-block;${BUTTON_COLOURS};color:#ffffff;text-decoration:none;font-weight:600;padding:14px 24px;border-radius:10px">${label}</a></p>`;

const footerLink = (url: string, label: string): string =>
  `<a href="${escapeHtml(url)}" style="color:#6b7280;text-decoration:underline">${label}</a>`;

const footerBlock = (unsubscribeUrl: string, alreadyReviewedUrl?: string): string =>
  `<p style="margin:32px 0 0;padding-top:16px;border-top:1px solid #e5e7eb;font-size:13px;color:#6b7280">`
  + (alreadyReviewedUrl ? `${footerLink(alreadyReviewedUrl, 'Already left a review?')} &nbsp;·&nbsp; ` : '')
  + `${footerLink(unsubscribeUrl, 'Unsubscribe')}</p>`;

const footerText = (unsubscribeUrl: string, alreadyReviewedUrl?: string): string =>
  (alreadyReviewedUrl ? `Already left a review? ${alreadyReviewedUrl}\n` : '') + `Unsubscribe: ${unsubscribeUrl}`;

/** The property's public review link, or nothing if it is not one of Google's. */
export const publicReviewUrl = googleReviewUrl;

/**
 * What a guest gets after the first message. With a Google link it is a Google
 * reminder, for every guest who has not tapped a Google button: their rating and
 * note are deliberately not inputs, because Google bans asking only happy guests.
 * Without a link it is a private reminder to those who have not responded.
 */
export const followUpKind = (guest: { status: string; googleUrl?: string; clicked: boolean }):
  'google' | 'reminder' | null => {
  if (guest.googleUrl) {
    return !guest.clicked && ['sent', 'clicked', 'private_feedback'].includes(guest.status) ? 'google' : null;
  }
  return guest.status === 'sent' && !guest.clicked ? 'reminder' : null;
};

// GSM-7 only and one segment, like the other text messages. A sender name
// cannot receive a STOP reply, so the texts point to the link instead.
export const SMS_REMINDER_TEMPLATE = standardText('reminder', 'en');
const SMS_GOOGLE_TEMPLATE = standardText('google', 'en');
// Earlier standard wordings, still stored for some properties.
const OLD_SECOND_TEXTS = [
  'Hi {firstName}, still keen to hear how your stay at {locationName} went: {reviewLink} Reply STOP to opt out',
  'Hi {firstName}, help the next guest: review {locationName} on Google Maps: {reviewLink} Reply STOP to opt out',
];

/** The owner's own second text; the standard wording follows what the message is for. */
export const secondTextTemplate = (stored: string, google: boolean): string =>
  !stored || [SMS_REMINDER_TEMPLATE, SMS_GOOGLE_TEMPLATE, ...OLD_SECOND_TEXTS].includes(stored)
    ? (google ? SMS_GOOGLE_TEMPLATE : SMS_REMINDER_TEMPLATE)
    : stored;

/** Two days later: the one message that asks for a public review. */
export const composeShareEmail = (email: {
  firstName: string;
  locationName: string;
  googleUrl: string;
  alreadyReviewedUrl: string;
  unsubscribeUrl: string;
  photoUrl?: string;
}): { subject: string; text: string; html: string } => {
  const greeting = `Hi ${email.firstName || 'there'},`;
  const heading = 'Help the next guest';
  const ask = `Tell them honestly how your stay at ${email.locationName} was.`;
  const label = 'Review us on Google Maps';
  return {
    subject: heading,
    text: [
      greeting, heading, ask, `${label}: ${email.googleUrl}`,
      footerText(email.unsubscribeUrl, email.alreadyReviewedUrl),
    ].join('\n\n'),
    html: htmlPage(
      photoBlock(email.locationName, email.photoUrl)
      + `<p style="margin:0 0 8px">${escapeHtml(greeting)}</p>`
      + `<p style="margin:0 0 12px;font-size:22px;line-height:1.3;font-weight:700">${heading}</p>`
      + `<p style="margin:0">${escapeHtml(ask)}</p>`
      + `<p style="margin:24px 0"><a href="${escapeHtml(email.googleUrl)}" style="display:block;background-color:#1a73e8;color:#ffffff;text-align:center;text-decoration:none;font-weight:600;padding:14px 24px;border-radius:999px">${label}</a></p>`
      + footerBlock(email.unsubscribeUrl, email.alreadyReviewedUrl),
    ),
  };
};

/** The check-in during a stay: one question, one way to reach the host. */
export const composeCheckinEmail = (email: {
  firstName: string;
  locationName: string;
  question: string;
  helpUrl: string;
  photoUrl?: string;
  /** The host's own wording, filled in; it replaces the greeting, question and offer. */
  ownWords?: string;
}): { subject: string; text: string; html: string } => {
  const greeting = `Hi ${email.firstName || 'there'},`;
  const offer = `If you need anything at ${email.locationName}, your host is a tap away.`;
  const own = email.ownWords?.trim();
  if (own) {
    const paragraphs = own.split(/\n{2,}/).map(block => block.trim()).filter(Boolean);
    return {
      subject: 'How’s your stay?',
      text: [...paragraphs, `Message your host: ${email.helpUrl}`].join('\n\n'),
      html: htmlPage(
        photoBlock(email.locationName, email.photoUrl)
        + paragraphs.map(block => `<p style="margin:0 0 16px">${escapeHtml(block).replace(/\n/g, '<br>')}</p>`).join('')
        + buttonBlock(email.helpUrl, 'Message your host'),
      ),
    };
  }
  return {
    subject: 'How’s your stay?',
    text: [greeting, email.question, offer, `Message your host: ${email.helpUrl}`].join('\n\n'),
    html: htmlPage(
      photoBlock(email.locationName, email.photoUrl)
      + `<p style="margin:0 0 8px">${escapeHtml(greeting)}</p>`
      + `<p style="margin:0 0 12px;font-size:22px;line-height:1.3;font-weight:700">${escapeHtml(email.question)}</p>`
      + `<p style="margin:0">${escapeHtml(offer)}</p>`
      + buttonBlock(email.helpUrl, 'Message your host'),
    ),
  };
};

/** `"Property via ReviewSail" <address>`: whose stay it is, and who really sent it. */
export const inviteSender = (locationName: string, fromEmail: string): string => {
  const address = fromEmail.match(/<([^>]+)>/)?.[1] ?? fromEmail;
  const name = (locationName || '').replace(/["\\<>]/g, '').replace(/\s+/g, ' ').trim();
  return name ? `"${name} via ReviewSail" <${address}>` : address;
};

// One plain address: no display name, list, line break or doubled dot.
const PLAIN_ADDRESS = /^(?!\.)(?!.*\.\.)[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+(?<!\.)@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/;

/**
 * The host's contact address, or nothing. The email provider rejects the whole
 * message for a bad reply address, and a rejected invite is never retried.
 */
export const replyToAddress = (contactEmail?: string | null): string | undefined => {
  const address = (contactEmail || '').trim();
  return PLAIN_ADDRESS.test(address) ? address : undefined;
};

/** The body of every guest email: replies go to the host, not to ReviewSail. */
export const guestEmail = (message: {
  locationName: string;
  fromEmail: string;
  contactEmail?: string | null;
  to: string;
  subject: string;
  text: string;
  html?: string;
}) => ({
  from: inviteSender(message.locationName, message.fromEmail),
  to: message.to,
  subject: message.subject,
  text: message.text,
  html: message.html,
  reply_to: replyToAddress(message.contactEmail),
});

/**
 * The owner's words around the button: what reads before it, with {reviewLink}
 * left in where the link sits mid-sentence, and the sign-off after it.
 * Settings → Messages previews the email with this too.
 */
export const inviteEmailWords = (
  template: string,
  guest: { firstName: string; lastName: string; locationName: string },
): { intro: string; signOff: string } => {
  const { locationName } = guest;

  // Function replacements, so a "$" in a name is not read as a pattern.
  const fill = (part: string) => {
    const filled = part
      .replace(/{firstName}/g, () => guest.firstName)
      .replace(/{lastName}/g, () => guest.lastName)
      .replace(/{locationName}/g, () => locationName);
    // "Hi , thanks" for a guest with no name.
    return guest.firstName ? filled : filled.replace(/ +([!,.?])/g, '$1');
  };

  const [rawBefore, ...rest] = template.split(LINK_SLOT);
  const rawAfter = rest.join('');
  const sameLine = rawAfter.split('\n')[0];
  const midSentence = /[\p{L}\p{N}]/u.test(sameLine);

  // What reads before the button, and anything the owner wrote after the link.
  let intro: string;
  let outro = '';
  if (midSentence) {
    intro = `${fill(rawBefore)}${LINK_SLOT}${fill(rawAfter)}`.trim();
  } else {
    // "...how it went: {reviewLink}" would otherwise end on a bare colon.
    intro = fill(rawBefore).trim().replace(/\s*[:\-–—]$/, '.');
    outro = fill(rawAfter.slice(sameLine.length)).trim();
  }

  // An owner who wrote something after the link has already signed off.
  return { intro, signOff: outro || `Thank you,\n${locationName}` };
};

/** The subject of the first email and of its reminder. Short, so it stays on one line. */
export const inviteSubject = (reminder?: boolean): string =>
  reminder ? 'Reminder: how was your stay?' : 'How was your stay?';

export const composeInviteEmail = (email: InviteEmail): { subject: string; text: string; html: string } => {
  const { locationName, reviewUrl, alreadyReviewedUrl, unsubscribeUrl } = email;
  const own = inviteEmailWords(email.template, email);
  // Saved wording holds no contact details; names filled into it can still add up to some.
  const { intro, signOff } = hasContactDetails(`${own.intro}\n${own.signOff}`) ? inviteEmailWords(EMAIL_WORDING, email) : own;
  // The sender already names the property.
  const subject = inviteSubject(email.reminder);

  const text = [
    intro.replace(LINK_SLOT, () => reviewUrl),
    `${BUTTON_LABEL}: ${reviewUrl}`,
    signOff,
    footerText(unsubscribeUrl, alreadyReviewedUrl),
  ].filter(Boolean).join('\n\n');

  const paragraphs = (value: string) => value
    .split(/\n{2,}/)
    .filter(Boolean)
    .map(block => `<p style="margin:0 0 16px">${escapeHtml(block).replace(/\n/g, '<br>')}</p>`)
    .join('')
    .replace(LINK_SLOT, () => `<a href="${escapeHtml(reviewUrl)}" style="color:#0071c2">this link</a>`);

  const html = htmlPage(
    photoBlock(locationName, email.photoUrl)
    + paragraphs(intro)
    + buttonBlock(reviewUrl, BUTTON_LABEL)
    + paragraphs(signOff)
    + footerBlock(unsubscribeUrl, alreadyReviewedUrl),
  );

  return { subject, text, html };
};
