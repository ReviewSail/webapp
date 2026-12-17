// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { GOOGLE_LINKS, OTHER_LINKS } from './contentRuleCases';
import { assessGoogleReviewUrl, isUsableReviewUrl } from './googleReviewUrl';

describe('the review link a host pastes', () => {
  it.each(GOOGLE_LINKS)('takes %s', url => {
    expect(isUsableReviewUrl(url)).toBe(true);
    expect(assessGoogleReviewUrl(url).normalized).toBe(url.trim());
  });
  it.each(OTHER_LINKS.filter(url => url && !url.startsWith('http://')))('refuses %s, and says what to paste', url => {
    expect(assessGoogleReviewUrl(url)).toMatchObject({ kind: 'invalid', opensReviewComposer: false, message: expect.any(String) });
  });
  it('knows which links open the review box', () => {
    expect(assessGoogleReviewUrl('https://search.google.com/local/writereview?placeid=ChIJabc')).toMatchObject({ kind: 'review-link', opensReviewComposer: true });
    expect(assessGoogleReviewUrl('https://g.page/r/CabcDEF_123/review')).toMatchObject({ kind: 'review-link', opensReviewComposer: true });
    expect(assessGoogleReviewUrl('https://maps.app.goo.gl/abc')).toMatchObject({ kind: 'listing-link', opensReviewComposer: false });
  });
  it('turns a Place ID into a link, and http into https', () => {
    expect(assessGoogleReviewUrl('ChIJJ-BGbwoFWkYRU1tNih_tq3c')).toMatchObject({ kind: 'place-id', normalized: 'https://search.google.com/local/writereview?placeid=ChIJJ-BGbwoFWkYRU1tNih_tq3c' });
    expect(assessGoogleReviewUrl('http://g.page/r/CabcDEF_123/review')).toMatchObject({ kind: 'review-link', normalized: 'https://g.page/r/CabcDEF_123/review' });
  });
  it('explains Google’s own share links, which can lead anywhere', () => {
    expect(assessGoogleReviewUrl('https://share.google/abc123').message).toMatch(/share\.google/);
  });
  it('says nothing is wrong with no link yet', () => {
    expect(assessGoogleReviewUrl('  ')).toMatchObject({ kind: 'empty', normalized: '' });
    expect(isUsableReviewUrl('')).toBe(false);
  });
});
