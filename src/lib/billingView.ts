import { addDays, differenceInCalendarDays } from 'date-fns';
import { localToday, stayDateInput } from './stayDates';
import { propertyToday, safeTimezone } from './timezones';
import type { Location, Order, SubscriptionStatus } from '../context/ReviewSailContext';

/**
 * Which Billing card to show. During a free trial the period end is the
 * trial's end, so `currentPeriodEnd` is the date the trial stops.
 */
export type BillingView =
  | { kind: 'start' }
  | { kind: 'trial'; endsOn: Date | null; daysLeft: number | null; cancelled: boolean }
  | { kind: 'active'; renewsOn: Date | null }
  | { kind: 'cancelling'; endsOn: Date | null }
  | { kind: 'ended'; endedOn: Date | null }
  | { kind: 'past_due' };

/** How many reminder days before a trial ends without a card. */
export const TRIAL_REMINDER_DAYS = 3;

/**
 * The calendar day of a moment at the property, as noon on that day here, so
 * formatting and counting give the property's date wherever the host is.
 */
const dayOf = (when: Date | string | null, timezone?: string): Date | null => {
  const date = when ? new Date(when) : null;
  if (!date || !Number.isFinite(date.getTime())) return null;
  const [year, month, day] = (timezone ? propertyToday(safeTimezone(timezone), date) : localToday(date)).slice(0, 10).split('-').map(Number);
  return new Date(year, month - 1, day, 12);
};

/** Where billing days are counted: at the host's first property, as in the reminder email (claim_trial_reminder_v1). */
export const billingTimezone = (locations: Pick<Location, 'timezone' | 'createdAt'>[]): string | undefined =>
  [...locations].sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''))[0]?.timezone;

export function billingView({ status, currentPeriodEnd, cancelAtPeriodEnd, now, timezone }: {
  status: SubscriptionStatus;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  now: Date;
  /** Where days are counted; the host's own calendar without it. */
  timezone?: string;
}): BillingView {
  const end = dayOf(currentPeriodEnd, timezone);
  switch (status) {
    case 'past_due':
      return { kind: 'past_due' };
    case 'trialing':
      return {
        kind: 'trial',
        endsOn: end,
        // Calendar days: "ends today", not "0.4 days".
        daysLeft: end ? Math.max(0, differenceInCalendarDays(end, dayOf(now, timezone)!)) : null,
        cancelled: cancelAtPeriodEnd,
      };
    case 'active':
      return cancelAtPeriodEnd ? { kind: 'cancelling', endsOn: end } : { kind: 'active', renewsOn: end };
    case 'canceled':
      return { kind: 'ended', endedOn: end };
    default:
      return { kind: 'start' };
  }
}

/**
 * A trial in its last days with no card we know of. An unknown card counts as
 * none: the reminder is harmless to a host who has one, and missing it costs
 * the host their messages.
 */
export const trialEndingSoon = (view: BillingView, cardOnFile: boolean | null): boolean =>
  view.kind === 'trial' && !view.cancelled && view.daysLeft !== null
  && view.daysLeft <= TRIAL_REMINDER_DAYS && cardOnFile !== true;

/** "today", "tomorrow" or "in 3 days". */
export const whenDaysLeft = (daysLeft: number): string =>
  daysLeft <= 0 ? 'today' : daysLeft === 1 ? 'tomorrow' : `in ${daysLeft} days`;

export type StayCount = { count: number; properties: string[] };

/**
 * Stays that still have messages ahead of them: checking out on or after
 * `firstDay` (YYYY-MM-DD), not cancelled, and not the host's own test.
 * Checkout dates are calendar days saved as midnight UTC, so they are read
 * back as their UTC day.
 */
export function staysFrom(orders: Order[], locations: Pick<Location, 'id' | 'name'>[], firstDay: string): StayCount {
  const names = new Map(locations.map((location) => [location.id, location.name]));
  const properties = new Set<string>();
  let count = 0;
  for (const order of orders) {
    if (order.status === 'cancelled' || order.source === 'reviewsail_test' || !names.has(order.locationId)) continue;
    const checkout = stayDateInput(order.checkoutDate);
    if (!checkout || checkout < firstDay) continue;
    count += 1;
    properties.add(names.get(order.locationId)!);
  }
  return { count, properties: [...properties] };
}

/** Stays checking out today or later. */
export const upcomingStays = (orders: Order[], locations: Pick<Location, 'id' | 'name'>[], now: Date): StayCount =>
  staysFrom(orders, locations, localToday(now));

/** Stays checking out after the trial's last day, whose post-stay messages need the plan. */
export const staysAfter = (orders: Order[], locations: Pick<Location, 'id' | 'name'>[], lastDay: Date): StayCount =>
  staysFrom(orders, locations, localToday(addDays(lastDay, 1)));

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** "Gransäng has 3 upcoming stays" or "3 upcoming stays across 2 properties". */
export const upcomingStaysWords = ({ count, properties }: StayCount): string =>
  properties.length === 1
    ? `${properties[0]} has ${plural(count, 'upcoming stay', 'upcoming stays')}`
    : `${plural(count, 'upcoming stay', 'upcoming stays')} across ${properties.length} properties`;

/** "4 stays at Gransäng", "1 upcoming stay at Gransäng" or "4 stays across 2 properties". */
export const staysWords = ({ count, properties }: StayCount, { upcoming = false } = {}): string => {
  const stays = plural(count, upcoming ? 'upcoming stay' : 'stay', upcoming ? 'upcoming stays' : 'stays');
  return properties.length === 1 ? `${stays} at ${properties[0]}` : `${stays} across ${properties.length} properties`;
};
