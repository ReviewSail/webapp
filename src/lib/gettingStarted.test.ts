import { describe, expect, it } from 'vitest';
import { gettingStarted } from './gettingStarted';
import type { Location, Order, SubscriptionStatus } from '../context/ReviewSailContext';

const location = { id: 'a', googlePlaceUrl: '', photoPath: null } as unknown as Location;
const stay = (id: string, locationId = 'a', source: string | null = 'csv'): Order =>
  ({ id, locationId, customerId: 'guest', checkoutDate: '2026-12-07', status: 'completed', source });

describe('the getting-started list', () => {
  it('lists the seven steps in order, none done for a new property', () => {
    const list = gettingStarted({ location, orders: [], paid: false });
    expect(list.map(item => [item.key, item.done])).toEqual([
      ['setup', false], ['google', false], ['photo', false], ['test', false], ['guests', false], ['booking', false], ['plan', false],
    ]);
    expect(list.find(item => item.key === 'booking')!.label).toBe('Let Booking.com deliver your messages');
  });
  it('ticks each step off from what has actually happened at this property', () => {
    const list = gettingStarted({
      location: { ...location, onboardingComplete: true, googlePlaceUrl: 'https://g.page/r/example/review', photoPath: 'a/house.jpg', bookingComReady: true },
      orders: [stay('t', 'a', 'reviewsail_test'), stay('g')], paid: true,
    });
    expect(list.every(item => item.done)).toBe(true);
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
    expect(keys(['direct'])).toEqual(['setup', 'google', 'photo', 'test', 'guests', 'plan']);
  });
  it('counts the setup the host just finished', () => {
    const list = gettingStarted({ location: { ...location, onboardingComplete: true }, orders: [], paid: false });
    expect(list[0]).toEqual({ key: 'setup', label: 'Set up your property', done: true });
  });
  it('does not tick a Google link that would not open the review page', () => {
    const list = gettingStarted({ location: { ...location, googlePlaceUrl: 'not a link' }, orders: [], paid: false });
    expect(list.find(item => item.key === 'google')!.done).toBe(false);
  });
  it('offers the free trial only to an account that never had a plan', () => {
    const plan = (status: SubscriptionStatus) => gettingStarted({ location, orders: [], paid: false, status }).find(item => item.key === 'plan')!.label;
    expect(plan('inactive')).toBe('Start your free trial');
    expect(plan('canceled')).toBe('Restart your plan');
    expect(plan('past_due')).toBe('Update your payment');
  });
});
