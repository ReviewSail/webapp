import { describe, expect, it } from 'vitest';
import { AIRBNB_FAQ, airbnbMessages } from './airbnbMessages';

describe('ready-made Airbnb messages', () => {
  it('gives a check-in and a review request, with the property’s name', () => {
    const [checkin, review] = airbnbMessages('Gransäng Loft House', 'en');
    expect(checkin).toMatchObject({ id: 'checkin', when: 'On arrival day' });
    expect(checkin.text).toBe('Hi! Welcome to Gransäng Loft House. How are you settling in? If anything isn’t right, just reply here and we’ll sort it out.');
    expect(review).toMatchObject({ id: 'review', when: 'After checkout' });
    expect(review.text).toContain('Thank you for staying at Gransäng Loft House!');
    expect(review.text).toContain('a review here on Airbnb');
  });

  it('reads naturally without a property name', () => {
    const [checkin, review] = airbnbMessages('  ', 'en');
    expect(checkin.text.startsWith('Hi! Welcome. How are you settling in?')).toBe(true);
    expect(review.text.startsWith('Thank you for staying with us!')).toBe(true);
    const [svCheckin, svReview] = airbnbMessages('', 'sv');
    expect(svCheckin.text.startsWith('Hej! Välkommen. Har ni kommit i ordning?')).toBe(true);
    expect(svReview.text.startsWith('Tack för att ni bodde hos oss!')).toBe(true);
  });

  it('has a Swedish version of each', () => {
    const [checkin, review] = airbnbMessages('Gransäng Loft House', 'sv');
    expect(checkin.text).toBe('Hej! Välkommen till Gransäng Loft House. Har ni kommit i ordning? Om något inte stämmer, svara bara här så löser vi det.');
    expect(review.text).toContain('ett omdöme här på Airbnb');
  });

  it('keeps to Airbnb’s rules: no links, no contact details asked, no rating asked for', () => {
    for (const language of ['en', 'sv'] as const) {
      for (const { text } of airbnbMessages('Harbour Inn', language)) {
        expect(text).not.toMatch(/https?:|www\.|@|\.com\b|e-?mail|e-post|phone|telefon|whatsapp|5 stars|fem stjärnor/i);
      }
    }
  });

  it('answers the three questions hosts ask', () => {
    expect(AIRBNB_FAQ.map(item => item.q)).toEqual([
      'Why doesn’t ReviewSail message Airbnb guests?',
      'How does ReviewSail know a stay is from Airbnb?',
      'What can I still do for Airbnb guests?',
    ]);
  });
});
