import { describe, expect, it } from 'vitest';
import { googleReviewUrl, hasContactDetails } from '../../supabase/functions/process-reviews/contentRules';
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
