import { describe, expect, it } from 'vitest';
import { GUEST_LINK_CODE, legacyCode, linksFor, textLinkHost } from '../../supabase/functions/process-reviews/guestLinks';
import { composeText } from '../../supabase/functions/process-reviews/textRules';
import { encodeRequestId } from './shortLink';
import { analyzeSms } from './smsSegments';

const APP = 'https://app.reviewsail.com';
const REQUEST_ID = '03d364c0-b5e9-4692-929c-bdb891fcd3f2';
const OLD = encodeRequestId(REQUEST_ID)!;
const CODES = { review: 'K7pQ2xMa9Z', google: 'G4wN8tRb2H', stop: 'S9dV3kPq6M', help: 'C2mX7aTe5J', reviewed: 'R3eY6uWn8B' };

describe('guest links in messages', () => {
  it('writes a text’s link on the root domain, without https://, in 27 characters', () => {
    const links = linksFor(APP, REQUEST_ID, CODES);
    expect(links.text('review')).toBe('reviewsail.com/r/K7pQ2xMa9Z');
    expect(links.text('review')).toHaveLength(27);
    expect(links.text('google')).toBe('reviewsail.com/r/G4wN8tRb2H');
    expect(links.text('stop')).toBe('reviewsail.com/r/S9dV3kPq6M');
    expect(links.text('help')).toBe('reviewsail.com/r/C2mX7aTe5J');
  });

  it('keeps an email’s links on the app’s own address, with the same code', () => {
    // Hosts approve links to app.reviewsail.com in Booking.com's messaging.
    const links = linksFor(APP, REQUEST_ID, CODES);
    expect(links.email('review')).toBe('https://app.reviewsail.com/r/K7pQ2xMa9Z');
    expect(links.email('stop')).toBe('https://app.reviewsail.com/r/S9dV3kPq6M');
    expect(links.email('reviewed')).toBe('https://app.reviewsail.com/r/R3eY6uWn8B');
  });

  it('uses any other app address as it is, a preview say', () => {
    expect(textLinkHost('https://reviewsail-webapp-git-x.vercel.app/')).toBe('reviewsail-webapp-git-x.vercel.app');
    expect(linksFor('https://preview.example.dev', REQUEST_ID, CODES).text('review')).toBe('preview.example.dev/r/K7pQ2xMa9Z');
  });

  it.each([
    ['no codes at all', null],
    ['an error-shaped reply', { message: 'function guest_link_codes does not exist' }],
    ['a code that is not one', { review: 'K7pQ2xMa9', stop: 'K7pQ2xMa9Z0', google: 'O0lI1oO0lI', help: 7, reviewed: 'x' }],
  ])('sends the links used before short codes with %s', (_, codes) => {
    const links = linksFor(`${APP}/`, REQUEST_ID, codes);
    expect(links.text('review')).toBe(`${APP}/r/${OLD}`);
    expect(links.text('google')).toBe(`${APP}/g/${OLD}`);
    expect(links.text('stop')).toBe(`${APP}/u/${OLD}`);
    expect(links.text('help')).toBe(`${APP}/help/stay/${OLD}`);
    expect(links.email('review')).toBe(`${APP}/feedback-gate?request_id=${REQUEST_ID}`);
    expect(links.email('google')).toBe(`${APP}/g/${OLD}`);
    expect(links.email('stop')).toBe(`${APP}/unsubscribe?request_id=${REQUEST_ID}`);
    expect(links.email('help')).toBe(`${APP}/help/stay/${OLD}`);
    expect(links.email('reviewed')).toBe(`${APP}/already-reviewed?request_id=${REQUEST_ID}`);
  });

  it('keeps the old code exactly as the app reads it', () => {
    expect(legacyCode(REQUEST_ID)).toBe(OLD);
    expect(legacyCode('not-a-uuid')).toBeNull();
  });

  it('accepts only codes the database can make', () => {
    expect(GUEST_LINK_CODE.test('K7pQ2xMa9Z')).toBe(true);
    // No 0 O 1 I l o, nothing but letters and digits, exactly ten.
    for (const code of ['K7pQ2xMa90', 'K7pQ2xMa9O', 'K7pQ2xMa91', 'K7pQ2xMa9I', 'K7pQ2xMa9l', 'K7pQ2xMa9o',
      'K7pQ2xMa9-', 'K7pQ2xMa9', 'K7pQ2xMa9ZZ', OLD]) {
      expect(GUEST_LINK_CODE.test(code)).toBe(false);
    }
  });

  it('fits every standard text in one, in both languages, for a long name', () => {
    const links = linksFor(APP, REQUEST_ID, CODES);
    for (const language of ['en', 'sv'] as const) {
      for (const kind of ['initial', 'reminder', 'google', 'checkin'] as const) {
        const text = composeText({
          kind, stored: null, language, firstName: 'Christopher', locationName: 'Villa Solbacken Strandgården',
          reviewLink: kind === 'google' ? links.text('google') : kind === 'checkin' ? links.text('help') : links.text('review'),
          stopLink: links.text('stop'), question: 'first_night',
        });
        expect({ kind, language, segments: analyzeSms(text).segments }).toEqual({ kind, language, segments: 1 });
      }
    }
  });
});
