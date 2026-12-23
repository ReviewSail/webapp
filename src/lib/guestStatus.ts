import { isAirbnbStay } from './airbnb';
import type { Customer, GuestFeedback, MessageEvent, ReviewRequest } from '../context/ReviewSailContext';

export type GuestStatusKey = 'cancelled' | 'airbnb' | 'waiting' | 'asked' | 'bounced' | 'replied' | 'help' | 'unhappy' | 'tapped_google' | 'already_reviewed' | 'unsubscribed';

/**
 * Colour is spent on the two outcomes the owner wants (a private reply, a
 * Google tap) and the one that needs a reaction; the rest stay neutral.
 */
export const GUEST_STATUS_STYLE: Record<GuestStatusKey, string> = {
  cancelled: 'bg-canvas text-ink-muted border-line',
  airbnb:'bg-canvas text-ink-muted border-line',
  waiting: 'bg-caution-soft text-caution border-caution/20',
  asked: 'bg-canvas text-ink-muted border-line',
  bounced: 'bg-caution-soft text-caution border-caution/20',
  replied: 'bg-brand-50 text-brand-700 border-brand-100',
  help: 'bg-caution-soft text-caution border-caution/20',
  // Filled, so it stands out from 'Asked for help' at a glance.
  unhappy: 'bg-caution text-card border-caution',
  tapped_google: 'bg-positive-soft text-positive border-positive/20',
  already_reviewed: 'bg-positive-soft text-positive border-positive/20',
  unsubscribed: 'bg-critical-soft text-critical border-critical/20',
};

const LABELS: Record<GuestStatusKey, string> = {
  cancelled: 'Stay cancelled',
  airbnb:'Not messaged (Airbnb)',
  waiting: 'Waiting to send',
  asked: 'Asked',
  bounced: 'Email bounced',
  replied: 'Replied privately',
  help: 'Asked for help',
  unhappy: 'Unhappy',
  tapped_google: 'Tapped Google',
  already_reviewed: 'Already reviewed',
  unsubscribed: 'Unsubscribed',
};

/**
 * One plain status for a guest's invite, from the furthest thing they did:
 * Waiting to send → Asked → Replied privately → Tapped Google. A 1–3 star
 * private rating shows as Unhappy instead, whatever came after it. A Google tap is
 * the "clicked" message event (only a Google button records it); the request's
 * own 'clicked' status means a private rating, so it counts as a reply.
 * An email that bounced (the "bounced" event resend-status records) shows
 * until the guest does something: the owner would otherwise think they were
 * asked. A stay the host cancelled says so first: nothing more goes to it.
 */
export function guestStatus(
  request: Pick<ReviewRequest, 'id' | 'status' | 'sentAt'>,
  events: Pick<MessageEvent, 'requestId' | 'eventType' | 'createdAt'>[],
  feedbacks: (Pick<GuestFeedback, 'requestId' | 'kind' | 'createdAt'> & Partial<Pick<GuestFeedback, 'starRating'>>)[],
  /** The stay's booking source: an Airbnb stay is never messaged (see lib/airbnb). */
  source?: string | null,
  /** The stay's own status: 'cancelled' once the host cancels it. */
  stayStatus?: string | null,
): { key: GuestStatusKey; label: string; lastActivity?: string } {
  const mine = events.filter(event => event.requestId === request.id);
  const replies = feedbacks.filter(feedback => feedback.requestId === request.id);
  const tapped = mine.some(event => event.eventType === 'clicked');
  // An invite sent since, to a corrected address, puts a bounce behind it.
  const last = (type: string) => Math.max(...mine.filter(event => event.eventType === type).map(event => Date.parse(event.createdAt)));
  const bounced = mine.some(event => event.eventType === 'bounced') && !(last('sent') > last('bounced'));
  // 1 to 3 stars is stored as a 'complaint'. The owner needs to know about it
  // whatever the guest did next, so it outranks a Google tap.
  const unhappy = replies.some(feedback => feedback.kind === 'complaint' || (feedback.starRating != null && feedback.starRating <= 3));
  const key: GuestStatusKey =
    stayStatus === 'cancelled' ? 'cancelled'
    : request.status === 'opted_out' ? 'unsubscribed'
    : unhappy ? 'unhappy'
    : tapped ? 'tapped_google'
    : request.status === 'already_reviewed' ? 'already_reviewed'
    : replies.length && replies.every(feedback => feedback.kind === 'recovery') ? 'help'
    : replies.length || request.status === 'private_feedback' || request.status === 'clicked' ? 'replied'
    : bounced ? 'bounced'
    : request.status === 'pending' ? (isAirbnbStay(source) ? 'airbnb' : 'waiting')
    : 'asked';
  const moments = [request.sentAt, ...mine.map(event => event.createdAt), ...replies.map(feedback => feedback.createdAt)]
    .filter((value): value is string => !!value && Number.isFinite(Date.parse(value)));
  const lastActivity = moments.sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  return { key, label: LABELS[key], lastActivity };
}

/** Guests who wrote through the help page or QR code often leave no name. */
export function guestDisplayName(customer: Pick<Customer, 'firstName' | 'lastName'>, origin?: string | null): string {
  const name = `${customer.firstName ?? ''} ${customer.lastName ?? ''}`.trim();
  if (origin === 'qr' && (!name || name === 'Guest')) return 'Guest (from help page)';
  return name || 'Guest';
}

/** A message event as the owner reads it in a guest's history. */
export function messageEventLabel(eventType: string): string {
  if (eventType === 'midstay_checkin') return 'Check-in sent';
  if (eventType === 'bounced') return 'Email bounced';
  const words = eventType.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
