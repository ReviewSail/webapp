import { propertyDay } from './dashboardSummary';
import { guestDisplayName } from './guestStatus';
import { safeTimezone } from './timezones';
import { utcOffset } from './propertyTime';
import type { Customer, Order } from '../context/ReviewSailContext';

/**
 * The Overview's "Coming up" list. The rows come from the database function
 * upcoming_guest_messages, which asks the sending selector itself, so the list
 * shows what the hourly run will actually send.
 */
export type UpcomingKind = 'initial' | 'google' | 'reminder' | 'arrival' | 'first_night' | 'midstay';
export type UpcomingRow = { orderId: string; kind: UpcomingKind; dueAt: string };

const LABELS: Record<UpcomingKind, string> = {
  initial: '“How was your stay?” message',
  google: 'Google review reminder',
  reminder: 'Reminder',
  arrival: 'Arrival check-in',
  first_night: 'First-night check-in',
  // The older schedule; Settings calls it the older check-in.
  midstay: 'Older check-in',
};

/** The rows, or null when the reply is not the shape we asked for. */
export function readUpcoming(data: unknown): UpcomingRow[] | null {
  if (!Array.isArray(data)) return null;
  const rows: UpcomingRow[] = [];
  for (const row of data) {
    if (typeof row?.order_id !== 'string' || typeof row?.kind !== 'string' || !Object.prototype.hasOwnProperty.call(LABELS, row.kind)
      || typeof row?.due_at !== 'string' || !Number.isFinite(Date.parse(row.due_at))) return null;
    rows.push({ orderId: row.order_id, kind: row.kind, dueAt: row.due_at });
  }
  return rows;
}

const listNames = (names: string[]): string =>
  names.length <= 2 ? names.join(' and ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;

/** "Today, 3:00 PM", "Tomorrow, 10:00 AM" or "Friday, 10:00 AM", at the property. */
export function whenAtProperty(dueAt: string, timezone: string, now: Date): string {
  const zone = safeTimezone(timezone);
  const day = propertyDay(dueAt, zone);
  const tomorrow = new Date(`${propertyDay(now, zone)}T12:00:00Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const dayLabel = day === propertyDay(now, zone) ? 'Today'
    : day === tomorrow.toISOString().slice(0, 10) ? 'Tomorrow'
    : new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long' }).format(new Date(dueAt));
  const time = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(new Date(dueAt));
  return `${dayLabel}, ${time}`;
}

/**
 * The same moment on the host's own clock, for a host away from the property:
 * "4:00 AM your time", or with the day when that differs. Null when the host
 * keeps the property's time, or their zone isn't known.
 */
export function yourTime(dueAt: string, timezone: string, deviceZone: string | undefined, now: Date): string | null {
  if (!deviceZone) return null;
  const at = new Date(dueAt);
  try {
    if (utcOffset(safeTimezone(timezone), at) === utcOffset(deviceZone, at)) return null;
  } catch { return null; }
  const theirs = whenAtProperty(dueAt, timezone, now);
  const mine = whenAtProperty(dueAt, deviceZone, now);
  const [theirDay] = theirs.split(', ');
  const [myDay, myTime] = mine.split(', ');
  return `${theirDay === myDay ? myTime : mine} your time`;
}

/** One line per send time and kind of message, naming the guests as the guest list does. */
export function comingUp({ rows, orders, customers, timezone, deviceZone, now = new Date() }: {
  rows: UpcomingRow[]; orders: Order[]; customers: Customer[]; timezone: string; deviceZone?: string; now?: Date;
}): { key: string; when: string; yours: string | null; what: string; guests: string }[] {
  const orderMap = new Map(orders.map(order => [order.id, order]));
  const customerMap = new Map(customers.map(customer => [customer.id, customer]));
  const groups = new Map<string, { dueAt: string; kind: UpcomingKind; orders: Set<string>; names: string[] }>();
  for (const row of [...rows].sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt))) {
    const key = `${Date.parse(row.dueAt)}|${row.kind}`;
    const group = groups.get(key) ?? { dueAt: row.dueAt, kind: row.kind, orders: new Set<string>(), names: [] };
    if (!group.orders.has(row.orderId)) {
      const customer = customerMap.get(orderMap.get(row.orderId)?.customerId ?? '');
      group.orders.add(row.orderId);
      group.names.push(customer ? guestDisplayName(customer) : 'a guest');
    }
    groups.set(key, group);
  }
  return [...groups.entries()].map(([key, group]) => ({
    key,
    when: whenAtProperty(group.dueAt, timezone, now),
    yours: yourTime(group.dueAt, timezone, deviceZone, now),
    what: LABELS[group.kind],
    guests: listNames(group.names),
  }));
}
