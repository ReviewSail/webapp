import { expect, it } from 'vitest';
import { AIRBNB_NOTE, isAirbnbStay } from './airbnb';

it('knows an Airbnb stay by its source, whatever the case', () => {
  expect(isAirbnbStay('airbnb')).toBe(true);
  expect(isAirbnbStay('Airbnb')).toBe(true);
  for (const other of ['booking_com', 'direct', 'vrbo', '', null, undefined]) expect(isAirbnbStay(other)).toBe(false);
});

it('says why in one plain sentence', () => {
  expect(AIRBNB_NOTE).toBe('Airbnb guests get nothing from ReviewSail. Airbnb doesn’t allow review requests or surveys outside Airbnb.');
});
