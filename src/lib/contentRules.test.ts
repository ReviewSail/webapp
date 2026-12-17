import { describe, expect, it } from 'vitest';
import { googleReviewUrl, greetingNames, hasContactDetails } from '../../supabase/functions/process-reviews/contentRules';
import { CONTACT_DETAILS, GOOGLE_LINKS, ORDINARY_WORDS, OTHER_LINKS } from './contentRuleCases';

describe('no way to reach anyone in a host’s own words', () => {
  it.each(CONTACT_DETAILS)('finds one in %j', text => expect(hasContactDetails(text)).toBe(true));
  it.each(ORDINARY_WORDS)('leaves %j alone', text => expect(hasContactDetails(text)).toBe(false));
  it('reads nothing as nothing', () => {
    expect(hasContactDetails(null)).toBe(false);
    expect(hasContactDetails(undefined)).toBe(false);
  });
});

describe('the review link goes to Google', () => {
  it.each(GOOGLE_LINKS)('accepts %s', url => expect(googleReviewUrl(url)).toBe(new URL(url.trim()).href));
  it.each(OTHER_LINKS)('refuses %s', url => expect(googleReviewUrl(url)).toBeUndefined());
  it('refuses nothing at all', () => {
    expect(googleReviewUrl(null)).toBeUndefined();
    expect(googleReviewUrl(undefined)).toBeUndefined();
  });
});

describe('the name a guest is greeted by', () => {
  it('is the name on the stay', () => {
    expect(greetingNames({ first_name: ' Anna ', last_name: 'von  Sydow' })).toEqual({ firstName: 'Anna', lastName: 'von Sydow' });
    expect(greetingNames({ first_name: 'Åsa-Lena', last_name: "O'Brien" })).toEqual({ firstName: 'Åsa-Lena', lastName: "O'Brien" });
    expect(greetingNames({ first_name: null, last_name: undefined })).toEqual({ firstName: '', lastName: '' });
    expect(greetingNames(null)).toEqual({ firstName: '', lastName: '' });
  });
  it.each([
    ['evil.example', 'Svensson'], ['Anna', 'https://evil.example'], ['Anna', 'anna@evil.example'], ['070-123 45 67', ''],
    // Split over the two names.
    ['evil', '.com'], ['evil.', 'com'], ['070 123', '45 67'],
    // A message rather than a name.
    ['Your parcel is waiting, pay the customs fee today', ''],
  ])('is left out when it is %j %j', (first_name, last_name) => {
    expect(greetingNames({ first_name, last_name })).toEqual({ firstName: '', lastName: '' });
  });
});
