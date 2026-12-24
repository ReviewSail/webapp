import { isUsableReviewUrl } from './googleReviewUrl';
import { onlyAirbnb, takesSite } from './bookingSites';
import type { Location, Order, SubscriptionStatus } from '../context/ReviewSailContext';

export type GettingStartedKey = 'plan' | 'guests' | 'google' | 'maps' | 'photo' | 'test' | 'booking';
export type GettingStartedItem = { key: GettingStartedKey; label: string; done: boolean };

/** What has to happen before a guest gets a message. The rest can wait. */
export const NEEDED: GettingStartedKey[] = ['plan', 'guests'];

/**
 * What the Overview asks a new host to do after setup. Each step ticks itself off from what
 * has actually happened at this property, so nothing needs marking by hand.
 */
export function gettingStarted({ location, orders, paid, status = null, hadPlan = true }: {
  location: Location; orders: Order[]; paid: boolean; status?: SubscriptionStatus;
  /** False when only the free trial came before. */
  hadPlan?: boolean;
}): GettingStartedItem[] {
  const stays = orders.filter(order => order.locationId === location.id);
  return [
    // The free trial starts by itself when setup is finished, so this is only
    // for a trial or plan that ended, or an account from before that. Airbnb
    // guests get no messages, so a host with no others has nothing to pay for.
    ...(paid || onlyAirbnb(location.bookingSites) ? []
      : [{
        key: 'plan' as const, done: false,
        label: status === 'past_due' ? 'Update your payment' : status !== 'canceled' ? 'Start your free trial' : hadPlan ? 'Restart your plan' : 'Start your plan',
      }]),
    { key: 'guests', label: 'Add your first booking', done: stays.some(order => order.source !== 'reviewsail_test') },
    { key: 'google', label: 'Add your Google review link', done: isUsableReviewUrl(location.googlePlaceUrl ?? '') },
    // The host ticks this off in Settings. For a private home it is
    // optional: Google and Apple don't take one.
    { key: 'maps', label: 'Get found on maps', done: location.mapsDone === true || location.placeKind === 'home' },
    { key: 'photo', label: 'Add a photo of your place', done: !!location.photoPath },
    { key: 'test', label: 'See what guests get', done: stays.some(order => order.source === 'reviewsail_test') },
    // Booking.com holds back messages with links it hasn't approved. Nothing in
    // ReviewSail can see the extranet, so the host ticks this off themself.
    // Only for a host who takes Booking.com guests, or hasn't said where theirs book.
    ...(takesSite(location.bookingSites, 'booking_com')
      ? [{ key: 'booking' as const, label: 'Let Booking.com deliver your messages', done: !!location.bookingComReady }]
      : []),
  ];
}
