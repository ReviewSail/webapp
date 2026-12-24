import {
  BUTTON_LABEL, EMAIL_WORDING, composeCheckinEmail, composeShareEmail, inviteEmailWords, inviteSubject,
} from '../../supabase/functions/process-reviews/inviteEmail';
import { fillCheckin, ownCheckinWording } from '../../supabase/functions/process-reviews/textRules';
import { arrivalWaitsForMorning } from '../components/settings/CheckinSettings';
import type { CheckinChoice } from './checkinChoice';

/**
 * What setup shows a host their guests will get. The words come from the
 * sender's own functions, so a preview can't drift from the real message.
 */
export type MailPreview = {
  subject: string;
  /** Paragraphs above the button; a line break inside one is kept. */
  before: string[];
  /** The check-in's question, set large; null in other messages and in a host's own wording. */
  question: string | null;
  /** Between the question and the button. */
  offer: string[];
  button: string;
  after: string[];
  unsubscribe: boolean;
};

export const EXAMPLE_GUEST = 'Anna';
const paragraphs = (text: string) => text.split(/\n{2,}/).map(block => block.trim()).filter(Boolean);
// Never shown: the compose functions need somewhere for their links to go.
const NO_LINK = 'https://app.reviewsail.com';

/** The email after checkout, in the host's own wording if they have some. */
export function invitePreview(template: string | undefined, locationName: string): MailPreview {
  const { intro, signOff } = inviteEmailWords(template || EMAIL_WORDING, { firstName: EXAMPLE_GUEST, lastName: '', locationName });
  return {
    subject: inviteSubject(), before: paragraphs(intro.replace('{reviewLink}', 'this link')), question: null, offer: [],
    button: BUTTON_LABEL, after: paragraphs(signOff), unsubscribe: true,
  };
}

/** The first check-in the choice sends. */
export function checkinPreview(wording: string | undefined, locationName: string, choice: CheckinChoice): MailPreview {
  const guest = {
    firstName: EXAMPLE_GUEST, locationName,
    question: choice === 'legacy' ? 'general' : choice === 'day2' ? 'first_night' : 'arrival',
  } as const;
  const question = fillCheckin('{question}', guest);
  const own = ownCheckinWording(wording);
  const { subject, text } = composeCheckinEmail({
    ...guest, question, helpUrl: NO_LINK, ownWords: own ? fillCheckin(own, guest) : undefined,
  });
  const blocks = text.split('\n\n');
  const button = blocks.pop()!.replace(`: ${NO_LINK}`, '');
  return own
    ? { subject, before: blocks, question: null, offer: [], button, after: [], unsubscribe: false }
    : { subject, before: [blocks[0]], question, offer: blocks.slice(2), button, after: [], unsubscribe: false };
}

const CHECKIN_SUBJECT = composeCheckinEmail({ firstName: '', locationName: '', question: '', helpUrl: NO_LINK }).subject;
const SHARE_SUBJECT = composeShareEmail({ firstName: '', locationName: '', googleUrl: NO_LINK, alreadyReviewedUrl: NO_LINK, unsubscribeUrl: NO_LINK }).subject;

/** Every message a guest gets, in order, by the subject they see, and what it is for. */
export function guestTimeline({ checkin, google, arrival, timezone }: {
  checkin: CheckinChoice; google: boolean; arrival: string; timezone: string;
}): { when: string; what: string; why: string }[] {
  const late = arrivalWaitsForMorning(arrival, timezone);
  const onArrival = late ? 'Morning after arrival' : 'Arrival day';
  const checkins = {
    none: [], legacy: ['During the stay'], arrival: [onArrival], day2: ['Day after arrival'],
    // A late arrival pushes the first one to the next morning, and it is then the only one.
    both: late ? [onArrival] : [onArrival, 'Day after arrival'],
  }[checkin];
  return [
    ...checkins.map(when => ({ when, what: CHECKIN_SUBJECT, why: 'You hear about a problem while you can still fix it.' })),
    { when: 'Checkout day', what: inviteSubject(), why: 'Their answer comes to you, in private.' },
    google ? { when: 'Next morning', what: SHARE_SUBJECT, why: 'One tap takes them to your Google reviews.' }
      : { when: '3 days later', what: inviteSubject(true), why: 'Only for guests who haven’t answered.' },
  ];
}
