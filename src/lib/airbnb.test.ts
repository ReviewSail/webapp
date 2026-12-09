import { expect, it } from 'vitest';
import { AIRBNB_NOTE, isAirbnbStay, looksLikeAirbnb } from './airbnb';

it('knows an Airbnb stay by its source, whatever the case', () => {
  expect(isAirbnbStay('airbnb')).toBe(true);
  expect(isAirbnbStay('Airbnb')).toBe(true);
  for (const other of ['booking_com', 'direct', 'vrbo', '', null, undefined]) expect(isAirbnbStay(other)).toBe(false);
});

it('says why in one plain sentence', () => {
  expect(AIRBNB_NOTE).toBe('Airbnb asks hosts to keep reviews and feedback for Airbnb stays on Airbnb, so ReviewSail doesn’t message those guests.');
});

it('spots an Airbnb booking by its forwarding email, whatever source was picked', () => {
  for (const email of ['a1b2c3@guest.airbnb.com', 'Maria@AIRBNB.com ', 'x@reply.airbnb.com']) expect(looksLikeAirbnb(email, null)).toBe(true);
  for (const email of ['maria@example.com', 'x@notairbnb.com', 'x@airbnb.com.example.org', 'airbnb.com', '', null]) expect(looksLikeAirbnb(email, null)).toBe(false);
});

it('spots an Airbnb booking by its confirmation code: HM and eight letters or digits', () => {
  for (const ref of ['HMKZ9N3RTA', 'hm12345678', ' HMABCDEFGH ']) expect(looksLikeAirbnb(null, ref)).toBe(true);
  // Booking.com numbers, short codes and longer ones are not Airbnb's.
  for (const ref of ['4123456789', 'HM1234567', 'HM123456789', 'XHM1234567', 'R1', '', null]) expect(looksLikeAirbnb(null, ref)).toBe(false);
});
