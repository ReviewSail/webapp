import { isAirbnbStay } from './airbnb';
import { safeTimezone } from './timezones';
import { guestDisplayName } from './guestStatus';
import type { Customer, GuestFeedback, MessageEvent, Order, ReviewRequest } from '../context/ReviewSailContext';

/** Calendar dates in the property's timezone, including today. */
export function propertyDay(value: Date | string, timezone: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: safeTimezone(timezone), year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type)?.value).join('-');
}

export function dashboardSummary({ locationId, timezone, orders, requests, events, feedbacks, customers, enableEmail, enableSms, now = new Date() }: {
  locationId: string; timezone: string; orders: Order[]; requests: ReviewRequest[];
  events: MessageEvent[]; feedbacks: GuestFeedback[]; customers: Customer[];
  enableEmail: boolean; enableSms: boolean; now?: Date;
}) {
  const today = propertyDay(now, timezone);
  const start = new Date(`${today}T12:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 29);
  const firstDay = start.toISOString().slice(0, 10);
  const inPeriod = (value?: string) => {
    if (!value || new Date(value).getTime() > now.getTime()) return false;
    const day = propertyDay(value, timezone);
    return day >= firstDay && day <= today;
  };
  const locationOrders = orders.filter(order => order.locationId === locationId);
  const orderMap = new Map(locationOrders.map(order => [order.id, order]));
  const customerMap = new Map(customers.map(customer => [customer.id, customer]));
  // Asks to real guests: not help-page notes, not the owner's own test emails.
  const outbound = requests.filter(request => request.origin !== 'qr' && orderMap.has(request.orderId)
    && orderMap.get(request.orderId)!.source !== 'reviewsail_test');
  const requestIds = new Set(outbound.map(request => request.id));
  const firstClicks = new Map<string, string>();
  for (const event of events) {
    if (!requestIds.has(event.requestId) || !Number.isFinite(Date.parse(event.createdAt))) continue;
    if (event.eventType !== 'clicked') continue;
    const earlier = firstClicks.get(event.requestId);
    if (!earlier || Date.parse(event.createdAt) < Date.parse(earlier)) firstClicks.set(event.requestId, event.createdAt);
  }
  // Airbnb stays are never messaged (lib/airbnb), so they wait for nothing.
  const pending = outbound.filter(request => request.status === 'pending' && orderMap.get(request.orderId)?.status === 'completed'
    && !isAirbnbStay(orderMap.get(request.orderId)?.source));
  const missingContact = pending.filter(request => {
    const customer = customerMap.get(orderMap.get(request.orderId)!.customerId);
    return !(enableEmail && customer?.email?.trim()) && !(enableSms && customer?.phone?.trim());
  });
  const locationFeedback = feedbacks.filter(feedback => feedback.locationId === locationId);
  // One chain, the same guests throughout: those asked in the period, and how
  // many of them wrote or tapped Google (whenever they did). So no later number
  // can be larger than "asked".
  const asked = outbound.filter(request => inPeriod(request.sentAt));
  const askedIds = new Set(asked.map(request => request.id));
  const fromAsked = (feedback: GuestFeedback) => !!feedback.requestId && askedIds.has(feedback.requestId);
  // Every request of the property, the help-page ones too, to name who wrote.
  const requestMap = new Map(requests.filter(request => orderMap.has(request.orderId)).map(request => [request.id, request]));
  const writerName = (feedback: GuestFeedback): string => {
    if (feedback.guestName?.trim()) return feedback.guestName.trim();
    const request = requestMap.get(feedback.requestId ?? '');
    const customer = request && customerMap.get(orderMap.get(request.orderId)!.customerId);
    return customer ? guestDisplayName(customer, request.origin) : 'A guest';
  };
  // Replies to the owner's own test emails. Analytics never counts them, so
  // neither do these numbers; the latest notes mark them instead.
  const testOrderIds = new Set(locationOrders.filter(order => order.source === 'reviewsail_test').map(order => order.id));
  const isTest = (feedback: GuestFeedback) => testOrderIds.has(requestMap.get(feedback.requestId ?? '')?.orderId ?? '');
  // Written on the help page: the property's poster, or a stay's help link.
  const fromHelpPage = (feedback: GuestFeedback) => !feedback.requestId || requestMap.get(feedback.requestId)?.origin === 'qr';
  const outside = locationFeedback.filter(feedback => inPeriod(feedback.createdAt) && !fromAsked(feedback) && !isTest(feedback));
  return {
    sent: asked.length,
    replied: new Set(locationFeedback.filter(fromAsked).map(feedback => feedback.requestId)).size,
    clicked: asked.filter(request => firstClicks.has(request.id)).length,
    // Notes in the period that aren't replies to these asks, by where they came from.
    helpPageNotes: outside.filter(fromHelpPage).length,
    earlierNotes: outside.filter(feedback => !fromHelpPage(feedback)).length,
    unread: locationFeedback.filter(feedback => feedback.kind !== 'rating' && !feedback.isRead).length,
    queued: pending.length,
    missingContact: missingContact.length,
    hasActivity: outbound.length > 0 || locationFeedback.length > 0,
    latestNotes: locationFeedback
      .filter(feedback => feedback.feedbackText?.trim() || feedback.starRating)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, 3)
      .map(feedback => ({ ...feedback, writer: writerName(feedback), isTest: isTest(feedback) })),
  };
}
