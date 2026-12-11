import { describe, expect, it } from 'vitest';
import { formatInviteTime } from './timezones';
import { dashboardSummary } from './dashboardSummary';
import type { GuestFeedback, MessageEvent, Order, ReviewRequest } from '../context/ReviewSailContext';
const now = new Date('2026-09-17T02:00:00Z'); // Still September 16 in New York.
const order: Order = { id: 'stay', locationId: 'a', customerId: 'guest', status: 'completed', checkoutDate: '2026-09-01' };
const request: ReviewRequest = { id: 'invite', orderId: 'stay', status: 'sent', origin: 'email', sentAt: '2026-09-01T14:00:00Z' };
const feedback: GuestFeedback = { id: 'feedback', locationId: 'a', requestId: 'invite', kind: 'complaint', starRating: 2, feedbackText: 'Help', guestName: null, guestEmail: null, managerResponse: null, isRead: false, createdAt: '2026-09-01T00:00:00Z' };
const event = (createdAt: string, requestId = 'invite'): MessageEvent => ({ id: createdAt, requestId, eventType: 'clicked', createdAt });
const base = { locationId: 'a', timezone: 'America/New_York', orders: [order], requests: [request], events: [], feedbacks: [], customers: [{ id: 'guest', firstName: 'Test', lastName: 'Guest', email: null }], enableEmail: true, enableSms: false, now };

describe('property dashboard metrics', () => {
  it('handles invalid legacy timezone values and malformed timestamps safely', () => {
    expect(dashboardSummary({ ...base, timezone: 'Invalid/Zone' }).sent).toBe(1);
    expect(formatInviteTime('not-a-date', 'Invalid/Zone')).toBe('—');
    expect(formatInviteTime('2026-09-01T14:00:00Z', 'Invalid/Zone')).toContain('Sep 1');
  });
  it('includes the whole first property day and excludes earlier or future sends', () => {
    const sent = ['2026-08-18T03:59:59Z', '2026-08-18T04:00:00Z', '2026-09-17T01:59:59Z', '2026-09-17T02:00:01Z'];
    expect(dashboardSummary({ ...base, requests: sent.map((sentAt, i) => ({ ...request, id: String(i), sentAt })) }).sent).toBe(2);
  });
  it('keeps sent invites after opt-out and feedback transitions, excluding QR rows', () => {
    expect(dashboardSummary({ ...base, requests: [{ ...request, status: 'opted_out' }, { ...request, id: 'qr', origin: 'qr' }] }).sent).toBe(1);
  });
  it('counts each guest asked once, however often they tapped Google', () => {
    expect(dashboardSummary({ ...base, events: [event('2026-09-01T10:00:00Z'), event('2026-09-02T10:00:00Z')] }).clicked).toBe(1);
  });
  it('never counts more replies or taps than guests asked', () => {
    // The old page showed 2 asked and 5 replied: help-page notes and earlier
    // stays were counted as replies. They now get their own line.
    const old: ReviewRequest = { ...request, id: 'old', sentAt: '2026-07-01T10:00:00Z' };
    const result = dashboardSummary({ ...base, requests: [request, old],
      events: [event('2026-09-02T10:00:00Z', 'old')],
      feedbacks: [feedback, { ...feedback, id: 'again' }, { ...feedback, id: 'qr', requestId: null, createdAt: '2026-09-03T10:00:00Z' },
        { ...feedback, id: 'late', requestId: 'old', createdAt: '2026-09-04T10:00:00Z' }] });
    expect(result).toMatchObject({ sent: 1, replied: 1, clicked: 0, helpPageNotes: 1, earlierNotes: 1 });
  });
  it('does not substitute undated clicked status for timestamped activity', () => {
    expect(dashboardSummary({ ...base, requests: [{ ...request, status: 'clicked', sentAt: undefined }] })).toMatchObject({ sent: 0, clicked: 0 });
  });
  it('scopes metrics and attention to the selected property, including QR feedback', () => {
    const result = dashboardSummary({ ...base, orders: [order, { ...order, id: 'other', locationId: 'b' }], requests: [request, { ...request, id: 'other', orderId: 'other' }], events: [event('2026-09-01T10:00:00Z', 'other')], feedbacks: [feedback, { ...feedback, id: 'qr', requestId: null, kind: 'rating', starRating: 5 }, { ...feedback, id: 'other', locationId: 'b' }] });
    expect(result).toMatchObject({ sent: 1, clicked: 0, replied: 1, helpPageNotes: 1, earlierNotes: 0, unread: 1 });
  });
  it('does not treat notes as read or read as resolved', () => {
    expect(dashboardSummary({ ...base, feedbacks: [{ ...feedback, managerResponse: 'Internal note' }, { ...feedback, id: 'read', isRead: true }] }).unread).toBe(1);
  });
  it('excludes cancelled stays from the queue and checks only enabled contact channels', () => {
    const result = dashboardSummary({ ...base, orders: [order, { ...order, id: 'cancelled', status: 'cancelled' }], requests: [{ ...request, status: 'pending' }, { ...request, id: 'cancelled', orderId: 'cancelled', status: 'pending' }], customers: [{ ...base.customers[0], phone: '+15555550123' }] });
    expect(result).toMatchObject({ queued: 1, missingContact: 1 });
    expect(dashboardSummary({ ...base, requests: [{ ...request, status: 'pending' }], enableSms: true, customers: [{ ...base.customers[0], phone: '+15555550123' }] }).missingContact).toBe(0);
  });
  it('never asks for contact details of Airbnb guests, who get no messages', () => {
    const airbnb = { ...order, id: 'airbnb', source: 'airbnb' };
    const result = dashboardSummary({ ...base, orders: [airbnb], requests: [{ ...request, orderId: 'airbnb', status: 'pending' }] });
    expect(result).toMatchObject({ queued: 0, missingContact: 0 });
  });
  it('keeps invites sent to Airbnb guests before the rule in the numbers', () => {
    const airbnb = { ...order, id: 'airbnb', source: 'airbnb' };
    const result = dashboardSummary({ ...base, orders: [airbnb], requests: [{ ...request, orderId: 'airbnb' }] });
    expect(result).toMatchObject({ sent: 1, hasActivity: true });
  });
  it('shows the three latest notes with a name, newest first', () => {
    const notes = [
      { ...feedback, id: 'oldest', createdAt: '2026-09-01T00:00:00Z' },
      { ...feedback, id: 'named', guestName: 'Anna', createdAt: '2026-09-05T00:00:00Z' },
      { ...feedback, id: 'empty', feedbackText: null, starRating: null, kind: 'recovery' as const, createdAt: '2026-09-09T00:00:00Z' },
      { ...feedback, id: 'stars', feedbackText: null, starRating: 5, kind: 'rating' as const, createdAt: '2026-09-04T00:00:00Z' },
      { ...feedback, id: 'nobody', requestId: null, createdAt: '2026-09-03T00:00:00Z' },
    ];
    const latest = dashboardSummary({ ...base, feedbacks: notes }).latestNotes;
    expect(latest.map(note => [note.id, note.writer])).toEqual([['named', 'Anna'], ['stars', 'Test Guest'], ['nobody', 'A guest']]);
    expect(notes[0].id).toBe('oldest');
  });
  it('does not count the owner’s own test emails as guests asked', () => {
    const result = dashboardSummary({ ...base, orders: [order, { ...order, id: 'test', source: 'reviewsail_test' }],
      requests: [request, { ...request, id: 'test-ask', orderId: 'test' }] });
    expect(result.sent).toBe(1);
  });
  it('leaves the owner’s test replies out of the counts, and marks them as tests', () => {
    // Analytics never counted them; Overview counted one as "a note from other stays".
    const result = dashboardSummary({ ...base, orders: [order, { ...order, id: 'test', source: 'reviewsail_test' }],
      requests: [request, { ...request, id: 'test-ask', orderId: 'test' }],
      feedbacks: [{ ...feedback, id: 'mine', requestId: 'test-ask', kind: 'rating', starRating: 5, feedbackText: null, createdAt: '2026-09-10T00:00:00Z' }] });
    expect(result).toMatchObject({ helpPageNotes: 0, earlierNotes: 0 });
    expect(result.latestNotes.map(note => [note.id, note.isTest])).toEqual([['mine', true]]);
  });
  it('counts a help-page note sent through a stay’s help link as from the help page', () => {
    const result = dashboardSummary({ ...base, requests: [request, { ...request, id: 'help', origin: 'qr' }],
      feedbacks: [{ ...feedback, id: 'via-link', requestId: 'help', createdAt: '2026-09-10T00:00:00Z' }] });
    expect(result).toMatchObject({ helpPageNotes: 1, earlierNotes: 0 });
    expect(result.latestNotes[0].isTest).toBe(false);
  });
});
