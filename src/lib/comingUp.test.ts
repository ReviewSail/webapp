import { describe, expect, it } from 'vitest';
import { comingUp, readUpcoming, whenAtProperty } from './comingUp';
import type { Customer, Order } from '../context/ReviewSailContext';

const now = new Date('2026-12-08T21:30:00Z'); // 22:30 on Tuesday in Stockholm.
const orders: Order[] = ['a', 'b', 'c', 'd'].map(id => ({ id, locationId: 'loc', customerId: `guest-${id}`, status: 'completed', checkoutDate: '2026-12-07' }));
const customers: Customer[] = [
  { id: 'guest-a', firstName: 'Anna', lastName: 'Berg', email: null },
  { id: 'guest-b', firstName: 'Erik', lastName: 'Lund', email: null },
  { id: 'guest-c', firstName: 'Sara', lastName: 'Ek', email: null },
];
const row = (order_id: string, kind: string, due_at: string) => ({ order_id, kind, due_at });

describe('reading the planned messages', () => {
  it('accepts the rows the database returns', () => {
    expect(readUpcoming([row('a', 'google', '2026-12-09T09:00:00+00:00')]))
      .toEqual([{ orderId: 'a', kind: 'google', dueAt: '2026-12-09T09:00:00+00:00' }]);
    expect(readUpcoming([])).toEqual([]);
  });
  it('refuses anything else rather than guessing', () => {
    expect(readUpcoming(null)).toBeNull();
    expect(readUpcoming([row('a', 'toString', '2026-12-09T09:00:00Z')])).toBeNull();
    expect(readUpcoming([row('a', 'google', 'soon')])).toBeNull();
  });
});

describe('the Coming up lines', () => {
  it('says today, tomorrow or the weekday, at the property', () => {
    expect(whenAtProperty('2026-12-08T22:00:00Z', 'Europe/Stockholm', now)).toBe('Today, 11:00 PM');
    expect(whenAtProperty('2026-12-09T09:00:00Z', 'Europe/Stockholm', now)).toBe('Tomorrow, 10:00 AM');
    expect(whenAtProperty('2026-12-11T12:00:00Z', 'Europe/Stockholm', now)).toBe('Friday, 1:00 PM');
  });
  it('puts guests getting the same message at the same time on one line', () => {
    const rows = readUpcoming([
      row('c', 'initial', '2026-12-11T12:00:00Z'),
      row('a', 'google', '2026-12-09T09:00:00Z'),
      row('b', 'google', '2026-12-09T09:00:00Z'),
    ])!;
    expect(comingUp({ rows, orders, customers, timezone: 'Europe/Stockholm', now }).map(({ when, what, guests }) => [when, what, guests])).toEqual([
      ['Tomorrow, 10:00 AM', 'Google review reminder', 'Anna Berg and Erik Lund'],
      ['Friday, 1:00 PM', '“How was your stay?” message', 'Sara Ek'],
    ]);
  });
  it('keeps a long line short and still counts a guest it cannot name', () => {
    const rows = readUpcoming(['a', 'b', 'c', 'd'].map(id => row(id, 'arrival', '2026-12-09T15:00:00Z')))!;
    expect(comingUp({ rows, orders, customers, timezone: 'Europe/Stockholm', now })[0].guests).toBe('Anna Berg, Erik Lund and 2 more');
  });
  it('adds the host’s own time when they are on another clock', () => {
    const rows = readUpcoming([row('a', 'google', '2026-12-09T09:00:00Z'), row('b', 'arrival', '2026-12-08T23:30:00Z')])!;
    const yours = (deviceZone?: string) => comingUp({ rows, orders, customers, timezone: 'Europe/Stockholm', deviceZone, now })
      .map(({ when, yours }) => [when, yours]);
    // 16:30 on Tuesday in New York.
    expect(yours('America/New_York')).toEqual([
      ['Tomorrow, 12:30 AM', 'Today, 6:30 PM your time'],
      ['Tomorrow, 10:00 AM', '4:00 AM your time'],
    ]);
    expect(yours('Europe/Berlin')).toEqual([['Tomorrow, 12:30 AM', null], ['Tomorrow, 10:00 AM', null]]);
    expect(yours()).toEqual([['Tomorrow, 12:30 AM', null], ['Tomorrow, 10:00 AM', null]]);
  });
});

it('names each check-in as Settings does', () => {
  const rows = readUpcoming([row('a', 'first_night', '2026-12-09T09:00:00Z'), row('b', 'midstay', '2026-12-10T09:00:00Z')])!;
  expect(comingUp({ rows, orders, customers, timezone: 'Europe/Stockholm', now }).map(line => line.what)).toEqual(['First-night check-in', 'Older check-in']);
});
