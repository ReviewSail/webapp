import { describe, expect, it } from 'vitest';
import { guestDisplayName, guestStatus, messageEventLabel } from './guestStatus';

const request = (status: string, extra = {}) => ({ id: 'r', orderId: 'o', status, ...extra }) as any;
const tap = { id: 'e', requestId: 'r', eventType: 'clicked', createdAt: '2026-12-09T09:30:00Z' };

describe('one plain status per guest', () => {
  it('follows the guest from waiting to asked to replied to tapped Google', () => {
    expect(guestStatus(request('pending'), [], []).label).toBe('Waiting to send');
    expect(guestStatus(request('sent', { sentAt: '2026-12-08T09:00:00Z' }), [], []).label).toBe('Asked');
    expect(guestStatus(request('expired'), [], []).label).toBe('Asked');
    expect(guestStatus(request('private_feedback'), [], [{ requestId: 'r', kind: 'rating', starRating: 5, createdAt: '2026-12-08T10:00:00Z' } as any]).label).toBe('Replied privately');
    expect(guestStatus(request('clicked'), [], []).label).toBe('Replied privately');
    expect(guestStatus(request('private_feedback'), [tap], []).label).toBe('Tapped Google');
  });
  it('says a cancelled stay is cancelled, whatever the invite got to', () => {
    expect(guestStatus(request('pending'), [], [], 'direct', 'cancelled')).toMatchObject({ key: 'cancelled', label: 'Stay cancelled' });
    expect(guestStatus(request('sent', { sentAt: '2026-12-08T09:00:00Z' }), [tap], [], 'booking_com', 'cancelled').label).toBe('Stay cancelled');
    expect(guestStatus(request('pending'), [], [], 'direct', 'completed').label).toBe('Waiting to send');
  });
  it('says when a guest asked for help rather than replied', () => {
    expect(guestStatus(request('private_feedback', { origin: 'qr' }), [], [{ requestId: 'r', kind: 'recovery', createdAt: '2026-12-08T10:00:00Z' } as any]).label).toBe('Asked for help');
  });
  it('calls out a guest who rated the stay 1 to 3 stars', () => {
    const low = { requestId: 'r', kind: 'complaint', starRating: 2, createdAt: '2026-12-08T10:00:00Z' } as any;
    const status = guestStatus(request('private_feedback'), [], [low]);
    expect(status).toMatchObject({ key: 'unhappy', label: 'Unhappy' });
    // Still the thing to know, even after they asked for help or tapped Google.
    const help = { requestId: 'r', kind: 'recovery', starRating: null, createdAt: '2026-12-08T11:00:00Z' } as any;
    expect(guestStatus(request('private_feedback'), [tap], [help, low]).label).toBe('Unhappy');
    expect(guestStatus(request('already_reviewed'), [], [low]).label).toBe('Unhappy');
  });
  it('does not call a 4 or 5 star guest unhappy', () => {
    for (const starRating of [4, 5]) {
      expect(guestStatus(request('private_feedback'), [], [{ requestId: 'r', kind: 'rating', starRating, createdAt: '2026-12-08T10:00:00Z' } as any]).label).toBe('Replied privately');
    }
  });
  it('puts unsubscribing above everything else', () => {
    expect(guestStatus(request('opted_out'), [tap], []).label).toBe('Unsubscribed');
    expect(guestStatus(request('opted_out'), [], [{ requestId: 'r', kind: 'complaint', starRating: 1, createdAt: '2026-12-08T10:00:00Z' } as any]).label).toBe('Unsubscribed');
  });
  it('keeps already reviewed', () => {
    expect(guestStatus(request('already_reviewed'), [], []).label).toBe('Already reviewed');
  });
  it('gives the latest moment anything happened', () => {
    expect(guestStatus(request('sent', { sentAt: '2026-12-08T09:00:00Z' }), [tap], []).lastActivity).toBe('2026-12-09T09:30:00Z');
  });
});

describe('an email that bounced', () => {
  const bounce = { id: 'b', requestId: 'r', eventType: 'bounced', createdAt: '2026-12-08T09:05:00Z' };
  it('tells the owner instead of saying the guest was asked', () => {
    expect(guestStatus(request('sent', { sentAt: '2026-12-08T09:00:00Z' }), [bounce], [])).toMatchObject({ key: 'bounced', label: 'Email bounced' });
    // A check-in email can bounce before the stay's invite goes.
    expect(guestStatus(request('pending'), [bounce], []).key).toBe('bounced');
  });
  it('gives way to anything the guest did, since they were reached after all', () => {
    expect(guestStatus(request('private_feedback'), [bounce], []).key).toBe('replied');
    expect(guestStatus(request('sent'), [bounce, tap], []).key).toBe('tapped_google');
    expect(guestStatus(request('opted_out'), [bounce], []).key).toBe('unsubscribed');
  });
  it('is put behind by an invite sent since, until that one bounces too', () => {
    const sent = { ...bounce, id: 's', eventType: 'sent', createdAt: '2026-12-08T10:00:00Z' };
    expect(guestStatus(request('sent'), [bounce, sent], []).key).toBe('asked');
    expect(guestStatus(request('sent'), [{ ...sent, createdAt: '2026-12-08T09:00:00Z' }, bounce], []).key).toBe('bounced');
    expect(guestStatus(request('sent'), [bounce, sent, { ...bounce, id: 'b2', createdAt: '2026-12-08T10:01:00Z' }], []).key).toBe('bounced');
  });
  it('only counts this guest’s own bounce', () => {
    expect(guestStatus(request('sent'), [{ ...bounce, requestId: 'other' }], []).key).toBe('asked');
  });
  it('reads plainly in the guest’s history', () => {
    expect(messageEventLabel('bounced')).toBe('Email bounced');
    expect(messageEventLabel('midstay_checkin')).toBe('Check-in sent');
    expect(messageEventLabel('reminder_sent')).toBe('Reminder sent');
  });
});

describe('guest names', () => {
  it('names a guest who came through the help page', () => {
    expect(guestDisplayName({ firstName: 'Guest', lastName: '' } as any, 'qr')).toBe('Guest (from help page)');
    expect(guestDisplayName({ firstName: '', lastName: '' } as any, 'qr')).toBe('Guest (from help page)');
    expect(guestDisplayName({ firstName: 'Anna', lastName: 'Berg' } as any, 'qr')).toBe('Anna Berg');
    expect(guestDisplayName({ firstName: '', lastName: '' } as any, 'email')).toBe('Guest');
  });
});

describe('an Airbnb stay', () => {
  it('shows a waiting Airbnb guest as not messaged, with the reason', () => {
    const status = guestStatus({ id: 'r', status: 'pending', sentAt: undefined }, [], [], 'airbnb');
    expect(status).toMatchObject({ key: 'airbnb', label: 'Not messaged (Airbnb)' });
  });
  it('keeps what really happened for anything already sent', () => {
    expect(guestStatus({ id: 'r', status: 'sent', sentAt: '2026-09-01T10:00:00Z' }, [], [], 'airbnb').key).toBe('asked');
  });
});
