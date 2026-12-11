import { describe, expect, it } from 'vitest';
import { analyzeSms, previewSms } from './smsSegments';
import { composeText, standardText } from '../../supabase/functions/process-reviews/textRules';

describe('the text counter’s example values', () => {
  it('uses links as long as the ones guests get', () => {
    // https://app.reviewsail.com + /r/ + a 22-character code.
    expect(previewSms('{reviewLink}')).toHaveLength(51);
    expect(previewSms('{stopLink}')).toHaveLength(51);
    // The check-in's link to the host: /help/stay/ + the same code.
    expect(previewSms('{helpLink}')).toHaveLength(59);
  });

  it('counts a standard text exactly as long as the text that is sent', () => {
    const link = previewSms('{reviewLink}');
    const sent = composeText({
      kind: 'reminder', stored: null, language: 'en', firstName: 'Jean-Pierre',
      locationName: 'Gransang Loft House', reviewLink: link,
    });
    const counted = previewSms(standardText('reminder', 'en'), { locationName: 'Gransang Loft House' });
    expect(counted).toBe(sent);
    expect(analyzeSms(counted)).toMatchObject({ units: 158, segments: 1 });
  });
});
