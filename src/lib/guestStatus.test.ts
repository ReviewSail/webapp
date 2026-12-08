import { describe, expect, it } from 'vitest';
import { guestDisplayName, guestStatus } from './guestStatus';

const request = (status: string, extra = {}) => ({ id: 'r', orderId: 'o', status, ...extra }) as any;
const tap = { id: 'e', requestId: 'r', eventType: 'clicked', createdAt: '2026-12-09T09:30:00Z' };

describe('one plain status per guest', () => {
  it('follows the guest from waiting to asked to replied to tapped Google', () => {
    expect(guestStatus(request('pending'), [], []).label).toBe('Waiting to send');
    expect(guestStatus(request('sent', { sentAt: '2026-12-08T09:00:00Z' }), [], []).label).toBe('Asked');
    expect(guestStatus(request('expired'), [], []).label).toBe('Asked');
    expect(guestStatus(request('private_feedback'), [], [{ requestId: 'r', kind: 'complaint', createdAt: '2026-12-08T10:00:00Z' } as any]).label).toBe('Replied privately');
    expect(guestStatus(request('clicked'), [], []).label).toBe('Replied privately');
    expect(guestStatus(request('private_feedback'), [tap], []).label).toBe('Tapped Google');
  });
  it('says when a guest asked for help rather than replied', () => {
    expect(guestStatus(request('private_feedback', { origin: 'qr' }), [], [{ requestId: 'r', kind: 'recovery', createdAt: '2026-12-08T10:00:00Z' } as any]).label).toBe('Asked for help');
  });
  it('puts unsubscribing above everything else', () => {
    expect(guestStatus(request('opted_out'), [tap], []).label).toBe('Unsubscribed');
  });
  it('keeps already reviewed', () => {
    expect(guestStatus(request('already_reviewed'), [], []).label).toBe('Already reviewed');
  });
  it('gives the latest moment anything happened', () => {
    expect(guestStatus(request('sent', { sentAt: '2026-12-08T09:00:00Z' }), [tap], []).lastActivity).toBe('2026-12-09T09:30:00Z');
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
