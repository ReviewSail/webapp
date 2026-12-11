import { describe, expect, it } from 'vitest';
import { analyzeSms, previewSms } from './smsSegments';
import { composeText, standardText } from '../../supabase/functions/process-reviews/textRules';
import { linksFor } from '../../supabase/functions/process-reviews/guestLinks';

describe('the text counter’s example values', () => {
  it('uses links as long as the ones guests get', () => {
    // reviewsail.com/r/ + a 10-character code, for every page a text links to.
    for (const placeholder of ['{reviewLink}', '{stopLink}', '{helpLink}']) {
      expect(previewSms(placeholder)).toBe('reviewsail.com/r/K7pQ2xMa9Z');
    }
    const links = linksFor('https://app.reviewsail.com', '03d364c0-b5e9-4692-929c-bdb891fcd3f2', { review: 'R3eY6uWn8B' });
    expect(previewSms('{reviewLink}')).toHaveLength(links.text('review').length);
  });

  it('counts a standard text exactly as long as the text that is sent', () => {
    const link = previewSms('{reviewLink}');
    const sent = composeText({
      kind: 'reminder', stored: null, language: 'en', firstName: 'Jean-Pierre',
      locationName: 'Gransang Loft House', reviewLink: link,
    });
    const counted = previewSms(standardText('reminder', 'en'), { locationName: 'Gransang Loft House' });
    expect(counted).toBe(sent);
    expect(analyzeSms(counted)).toMatchObject({ units: 134, segments: 1 });
  });
});
