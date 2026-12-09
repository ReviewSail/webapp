import { describe, expect, it } from 'vitest';
import { guestLinkPath, guestStayIssues, type GuestStayForm } from './guestLink';

const today = '2026-12-09';
const ok: GuestStayForm = { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com', phone: '', checkin: '2026-12-20', checkout: '2026-12-23' };

describe('the guest details link', () => {
  it('builds the address only from a well-formed code', () => {
    expect(guestLinkPath('a1b2c3d4e5f60718')).toBe('/stay/a1b2c3d4e5f60718');
    for (const bad of ['', null, undefined, 'short', 'A1B2C3D4E5F60718', '../a1b2c3d4e5f60']) expect(guestLinkPath(bad)).toBe('');
  });
});

describe('what the guest must fix before sending', () => {
  it('accepts a complete stay', () => expect(guestStayIssues(ok, today)).toEqual({}));
  it('accepts a stay that ends today and one booked a year ahead', () => {
    expect(guestStayIssues({ ...ok, checkin: '2026-12-07', checkout: today }, today)).toEqual({});
    expect(guestStayIssues({ ...ok, checkin: '2027-12-07', checkout: '2027-12-09' }, today)).toEqual({});
  });
  it('needs a first name, a real email and dates', () => {
    expect(guestStayIssues({ ...ok, firstName: '  ', email: 'ada@', checkin: '', checkout: '' }, today)).toEqual({
      firstName: 'Add your first name.', email: 'Check your email address.',
      checkin: 'Add your check-in date.', checkout: 'Add your check-out date.',
    });
  });
  it('checks a phone number only when one is given', () => {
    expect(guestStayIssues({ ...ok, phone: '+46 70' }, today)).toEqual({ phone: 'Check your phone number.' });
    expect(guestStayIssues({ ...ok, phone: '+46 70 123 45 67' }, today)).toEqual({});
  });
  it('rejects impossible or out-of-range stays', () => {
    expect(guestStayIssues({ ...ok, checkout: '2026-12-19' }, today).checkout).toBe('Check-out must be on or after check-in.');
    expect(guestStayIssues({ ...ok, checkin: '2026-12-01', checkout: '2027-02-15' }, today).checkout).toBe('Stays over 60 nights can’t be added here.');
    expect(guestStayIssues({ ...ok, checkin: '2026-12-01', checkout: '2026-12-08' }, today).checkout).toBe('This stay has already ended.');
    expect(guestStayIssues({ ...ok, checkin: '2027-12-08', checkout: '2027-12-10' }, today).checkout).toBe('Check-out must be within a year.');
  });
});
