import { describe, expect, it } from 'vitest';
import {
  billingView, staysAfter, staysWords, trialEndingSoon, upcomingStays, upcomingStaysWords, trialDaysWords, whenDaysLeft,
} from './billingView';
import type { Order } from '../context/ReviewSailContext';

// Local times, so the calendar-day counts hold in any time zone the suite runs in.
const at = (day: number, hour = 12, month = 12) => new Date(2026, month - 1, day, hour).toISOString();
const now = new Date(at(16));
const view = (status: any, currentPeriodEnd: string | null = at(25), cancelAtPeriodEnd = false) =>
  billingView({ status, currentPeriodEnd, cancelAtPeriodEnd, now });

describe('billingView', () => {
  it('starts every account that never had a plan', () => {
    expect(view(null)).toEqual({ kind: 'start' });
    expect(view('inactive')).toEqual({ kind: 'start' });
  });

  it('counts a trial down by calendar day, never below zero', () => {
    expect(view('trialing')).toMatchObject({ kind: 'trial', daysLeft: 9, cancelled: false });
    expect(view('trialing', at(16, 23))).toMatchObject({ daysLeft: 0 });
    expect(view('trialing', at(15))).toMatchObject({ daysLeft: 0 });
    expect(view('trialing', null)).toMatchObject({ kind: 'trial', endsOn: null, daysLeft: null });
    expect(view('trialing', at(25), true)).toMatchObject({ kind: 'trial', cancelled: true });
  });

  it('tells paying, cancelling, ended and failed payments apart', () => {
    expect(view('active')).toEqual({ kind: 'active', renewsOn: new Date(at(25)) });
    expect(view('active', at(25), true)).toMatchObject({ kind: 'cancelling' });
    expect(view('canceled')).toEqual({ kind: 'ended', endedOn: new Date(at(25)) });
    expect(view('past_due')).toEqual({ kind: 'past_due' });
    expect(view('active', 'not a date')).toEqual({ kind: 'active', renewsOn: null });
  });
});

describe('trialEndingSoon', () => {
  const lastDays = view('trialing', at(19));
  it('reminds in the last 3 days unless a card is saved', () => {
    expect(trialEndingSoon(lastDays, false)).toBe(true);
    expect(trialEndingSoon(lastDays, null)).toBe(true);
    expect(trialEndingSoon(lastDays, true)).toBe(false);
    expect(trialEndingSoon(view('trialing', at(20)), false)).toBe(false);
  });
  it('stays quiet for a cancelled trial and anything that is not a trial', () => {
    expect(trialEndingSoon(view('trialing', at(17), true), false)).toBe(false);
    expect(trialEndingSoon(view('active', at(17)), false)).toBe(false);
  });
  it('words the days left', () => {
    expect([0, 1, 2].map(whenDaysLeft)).toEqual(['today', 'tomorrow', 'in 2 days']);
    expect([0, 1, 2].map(trialDaysWords)).toEqual(['last day', '1 day left', '2 days left']);
  });
});

describe('stays', () => {
  const locations = [{ id: 'g', name: 'Gransäng' }, { id: 'h', name: 'Harbour Inn' }];
  const stay = (id: string, checkout: string, extra: Partial<Order> = {}): Order =>
    ({ id, customerId: 'c', locationId: 'g', checkoutDate: `${checkout}T00:00:00Z`, status: 'pending', ...extra });
  const orders = [
    stay('past', '2026-12-15'),
    stay('today', '2026-12-16'),
    stay('trial-end', '2026-12-25'),
    stay('after', '2026-12-26'),
    stay('later', '2027-01-04', { status: 'completed' }),
    stay('cancelled', '2026-12-30', { status: 'cancelled' }),
    stay('test', '2026-12-30', { source: 'reviewsail_test' }),
    stay('elsewhere', '2026-12-30', { locationId: 'gone' }),
  ];

  it('counts upcoming stays from today, leaving out cancelled ones and tests', () => {
    expect(upcomingStays(orders, locations, now)).toEqual({ count: 4, properties: ['Gransäng'] });
  });

  it("counts stays checking out after the trial's last day", () => {
    expect(staysAfter(orders, locations, new Date(at(25)))).toEqual({ count: 2, properties: ['Gransäng'] });
  });

  it('names one property, or counts several', () => {
    const two = [...orders, stay('harbour', '2026-12-28', { locationId: 'h' })];
    expect(upcomingStaysWords(upcomingStays(orders, locations, now))).toBe('Gransäng has 4 upcoming stays');
    expect(upcomingStaysWords({ count: 1, properties: ['Gransäng'] })).toBe('Gransäng has 1 upcoming stay');
    expect(upcomingStaysWords(upcomingStays(two, locations, now))).toBe('5 upcoming stays across 2 properties');
    expect(staysWords({ count: 1, properties: ['Gransäng'] })).toBe('1 stay at Gransäng');
    expect(staysWords({ count: 4, properties: ['Gransäng', 'Harbour Inn'] })).toBe('4 stays across 2 properties');
    expect(staysWords({ count: 3, properties: ['Gransäng'] }, { upcoming: true })).toBe('3 upcoming stays at Gransäng');
  });
});
