import { expect, it } from 'vitest';
import { canResendRequest } from './resend';

it('offers a send only for a waiting or sent invite', () => {
  expect(canResendRequest('pending', 'direct')).toBe(true);
  expect(canResendRequest('sent', 'booking_com')).toBe(true);
  for (const status of ['opted_out', 'already_reviewed', 'private_feedback', 'clicked'] as const) expect(canResendRequest(status, 'direct')).toBe(false);
});

it('never offers a send for an Airbnb stay, which the database would refuse', () => {
  expect(canResendRequest('pending', 'airbnb')).toBe(false);
  expect(canResendRequest('sent', 'Airbnb')).toBe(false);
});
