import { isUsableReviewUrl } from './googleReviewUrl';
import type { Location, Order } from '../context/ReviewSailContext';

export type GettingStartedKey = 'google' | 'photo' | 'test' | 'guests' | 'plan';
export type GettingStartedItem = { key: GettingStartedKey; label: string; done: boolean };

/**
 * The Overview's "Getting started" list. Each step ticks itself off from what
 * has actually happened at this property, so nothing needs marking by hand.
 */
export function gettingStarted({ location, orders, paid }: {
  location: Location; orders: Order[]; paid: boolean;
}): GettingStartedItem[] {
  const stays = orders.filter(order => order.locationId === location.id);
  return [
    { key: 'google', label: 'Add your Google review link', done: isUsableReviewUrl(location.googlePlaceUrl ?? '') },
    { key: 'photo', label: 'Add a photo of your property', done: !!location.photoPath },
    { key: 'test', label: 'Send yourself a test', done: stays.some(order => order.source === 'reviewsail_test') },
    { key: 'guests', label: 'Add your first guests', done: stays.some(order => order.source !== 'reviewsail_test') },
    { key: 'plan', label: 'Start your plan', done: paid },
  ];
}
