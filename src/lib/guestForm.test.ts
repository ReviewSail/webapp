import { describe, expect, it } from 'vitest';
import { guestFormError, type GuestFormValues } from './guestForm';

const today = new Date('2026-12-10T12:00:00');
const guest = (changes: Partial<GuestFormValues> = {}): GuestFormValues => ({
  firstName: 'Test', lastName: 'Guest', email: 'guest@example.invalid', phone: '',
  checkinDate: '2026-12-12', expectedArrival: '', checkoutDate: '2026-12-14', source: 'direct', ...changes,
});

describe('a guest typed by hand', () => {
  it('can be saved with a name, a way to reach them, a checkout date and a source', () => {
    expect(guestFormError(guest(), today)).toBeNull();
    expect(guestFormError(guest({ email: '', phone: '+46 70 123 45 67' }), today)).toBeNull();
  });
  it('needs both names', () => {
    expect(guestFormError(guest({ lastName: ' ' }), today)).toBe('First and last name are both required.');
  });
  it('needs an email or a phone, as the upload does', () => {
    expect(guestFormError(guest({ email: '', phone: '' }), today)).toMatch(/No email or phone/);
  });
  it('rejects a check-in after the checkout', () => {
    expect(guestFormError(guest({ checkinDate: '2026-12-15' }), today)).toBe('Check-in date is after check-out date');
  });
  it('needs a checkout date', () => {
    expect(guestFormError(guest({ checkoutDate: '' }), today)).toMatch(/check-out date/);
  });
  it('asks where the guest booked last, after the shared rules', () => {
    expect(guestFormError(guest({ source: '' }), today)).toBe('Choose where this guest booked.');
  });
  it('ignores an arrival time left over without a check-in date', () => {
    expect(guestFormError(guest({ checkinDate: '', expectedArrival: '15:00' }), today)).toBeNull();
  });
});
