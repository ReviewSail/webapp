import { expect, it } from 'vitest';
import { AIRBNB_NOTE, isAirbnbStay } from './airbnb';

it('knows an Airbnb stay by its source, whatever the case', () => {
  expect(isAirbnbStay('airbnb')).toBe(true);
  expect(isAirbnbStay('Airbnb')).toBe(true);
  for (const other of ['booking_com', 'direct', 'vrbo', '', null, undefined]) expect(isAirbnbStay(other)).toBe(false);
});

it('says why in one plain sentence', () => {
  expect(AIRBNB_NOTE).toBe('Airbnb asks hosts to keep reviews and feedback for Airbnb stays on Airbnb, so ReviewSail doesn’t message those guests.');
});
