import { isUsableReviewUrl } from './googleReviewUrl';
import { takesSite } from './bookingSites';
import type { Location, Order, SubscriptionStatus } from '../context/ReviewSailContext';

export type GettingStartedKey = 'setup' | 'google' | 'photo' | 'test' | 'guests' | 'booking' | 'plan';
export type GettingStartedItem = { key: GettingStartedKey; label: string; done: boolean };

/**
 * The Overview's "Getting started" list. Each step ticks itself off from what
 * has actually happened at this property, so nothing needs marking by hand.
 */
export function gettingStarted({ location, orders, paid, status = null }: {
  location: Location; orders: Order[]; paid: boolean; status?: SubscriptionStatus;
}): GettingStartedItem[] {
  const stays = orders.filter(order => order.locationId === location.id);
  return [
    // The five setup steps the host just went through count, so the list
    // doesn't open at "1 of 6" right after them.
    { key: 'setup', label: 'Set up your property', done: !!location.onboardingComplete },
    { key: 'google', label: 'Add your Google review link', done: isUsableReviewUrl(location.googlePlaceUrl ?? '') },
    { key: 'photo', label: 'Add a photo of your property', done: !!location.photoPath },
    { key: 'test', label: 'Send yourself a test', done: stays.some(order => order.source === 'reviewsail_test') },
    { key: 'guests', label: 'Add your first guests', done: stays.some(order => order.source !== 'reviewsail_test') },
    // Booking.com holds back messages with links it hasn't approved. Nothing in
    // ReviewSail can see the extranet, so the host ticks this off themself.
    // Only for a host who takes Booking.com guests, or hasn't said where theirs book.
    ...(takesSite(location.bookingSites, 'booking_com')
      ? [{ key: 'booking' as const, label: 'Let Booking.com deliver your messages', done: !!location.bookingComReady }]
      : []),
    // Only an account that never had a plan gets the free trial.
    { key: 'plan', label: status === 'past_due' ? 'Update your payment' : status === 'canceled' ? 'Restart your plan' : 'Start your free trial', done: paid },
  ];
}
