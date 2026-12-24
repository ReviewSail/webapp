import { describe, expect, it } from 'vitest';
import { gettingStarted } from './gettingStarted';
import type { Location, Order, SubscriptionStatus } from '../context/ReviewSailContext';

const location = { id: 'a', googlePlaceUrl: '', photoPath: null } as unknown as Location;
const stay = (id: string, locationId = 'a', source: string | null = 'csv'): Order =>
  ({ id, locationId, customerId: 'guest', checkoutDate: '2026-12-07', status: 'completed', source });

describe('the getting-started list', () => {
  it('lists what a guest’s first message needs, then what can wait', () => {
    const list = gettingStarted({ location, orders: [], paid: false });
    expect(list.map(item => [item.key, item.done])).toEqual([
      ['plan', false], ['guests', false], ['google', false], ['maps', false], ['photo', false], ['test', false], ['booking', false],
    ]);
    expect(list.find(item => item.key === 'booking')!.label).toBe('Let Booking.com deliver your messages');
  });
  it('ticks each step off from what has actually happened at this property', () => {
    const list = gettingStarted({
      location: { ...location, onboardingComplete: true, googlePlaceUrl: 'https://g.page/r/example/review', photoPath: 'a/house.jpg', bookingComReady: true, mapsDone: true },
      orders: [stay('t', 'a', 'reviewsail_test'), stay('g')], paid: true,
    });
    expect(list.every(item => item.done)).toBe(true);
    // The trial starts by itself, so there is nothing to tick off for it.
    expect(list.map(item => item.key)).not.toContain('plan');
  });
  it('does not count a test as a first guest, or another property’s stays', () => {
    const list = gettingStarted({ location, orders: [stay('t', 'a', 'reviewsail_test'), stay('other', 'b')], paid: false });
    expect(list.find(item => item.key === 'test')!.done).toBe(true);
    expect(list.find(item => item.key === 'guests')!.done).toBe(false);
  });
  it('asks only a host who takes Booking.com guests, or hasn’t said, to approve Booking.com', () => {
    const keys = (bookingSites: Location['bookingSites']) => gettingStarted({ location: { ...location, bookingSites }, orders: [], paid: false }).map(item => item.key);
    expect(keys(null)).toContain('booking');
    expect(keys(['booking_com', 'airbnb'])).toContain('booking');
    expect(keys(['direct', 'airbnb'])).not.toContain('booking');
    expect(keys(['direct'])).toEqual(['plan', 'guests', 'google', 'maps', 'photo', 'test']);
  });
  it('asks a host with only Airbnb guests for no plan: they get no messages', () => {
    const list = gettingStarted({ location: { ...location, bookingSites: ['airbnb'] }, orders: [], paid: false });
    expect(list.map(item => item.key)).not.toContain('plan');
  });
  it('does not tick a Google link that would not open the review page', () => {
    const list = gettingStarted({ location: { ...location, googlePlaceUrl: 'not a link' }, orders: [], paid: false });
    expect(list.find(item => item.key === 'google')!.done).toBe(false);
  });
  it('reminds about the maps until the place is listed, or can’t be', () => {
    const maps = (changes: Partial<Location>) => gettingStarted({ location: { ...location, ...changes }, orders: [], paid: false }).find(item => item.key === 'maps')!;
    expect(maps({})).toEqual({ key: 'maps', label: 'Get found on maps', done: false });
    expect(maps({ placeKind: 'lodging' }).done).toBe(false);
    expect(maps({ placeKind: 'lodging', mapsDone: true }).done).toBe(true);
    // Google and Apple don't take a private home, so once the host has said so, the rest is optional.
    expect(maps({ placeKind: 'home' }).done).toBe(true);
  });
  it('offers the free trial only to an account that never had a plan', () => {
    const plan = (status: SubscriptionStatus, hadPlan = true) => gettingStarted({ location, orders: [], paid: false, status, hadPlan }).find(item => item.key === 'plan')!.label;
    expect(plan('inactive')).toBe('Start your free trial');
    expect(plan('canceled')).toBe('Restart your plan');
    expect(plan('canceled', false)).toBe('Start your plan');
    expect(plan('past_due')).toBe('Update your payment');
  });
});
