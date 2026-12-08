import { describe, expect, it } from 'vitest';
import { composeInviteEmail, guestEmail, inviteSender, replyToAddress } from '../../supabase/functions/process-reviews/inviteEmail';

const DEFAULT_TEMPLATE =
  "Hi {firstName}, thanks for staying at {locationName}! If you have a moment, we'd love to hear how it went: {reviewLink}";

const base = {
  template: DEFAULT_TEMPLATE,
  firstName: 'Test',
  lastName: 'Guest',
  locationName: 'Gransäng Loft House',
  reviewUrl: 'https://app.example/feedback-gate?request_id=abc',
  alreadyReviewedUrl: 'https://app.example/already-reviewed?request_id=abc',
  unsubscribeUrl: 'https://app.example/unsubscribe?request_id=abc',
};

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const links = (html: string) => Array.from(parse(html).querySelectorAll('a'), a => [a.textContent, a.getAttribute('href')]);

describe('the review invite email', () => {
  it('has one button and two small footer links, with no web addresses on show', () => {
    const { html } = composeInviteEmail(base);

    expect(links(html)).toEqual([
      ['Tell us about your stay', base.reviewUrl],
      ['Already left a review?', base.alreadyReviewedUrl],
      ['Unsubscribe', base.unsubscribeUrl],
    ]);
    expect(parse(html).body.textContent).not.toContain('https://');
  });

  it('uses the ReviewSail blues, with a solid blue where a mail app drops gradients', () => {
    const button = parse(composeInviteEmail(base).html).querySelector('a')!.getAttribute('style');

    expect(button).toContain('background-color:#0071c2');
    expect(button).toContain('background-image:linear-gradient(105deg,#65baf2 0%,#0071c2 65%,#004aa4 100%)');
  });

  it('reads as a letter from the property', () => {
    const { subject, text, html } = composeInviteEmail(base);

    expect(subject).toBe('How was your stay at Gransäng Loft House?');
    expect(text).toBe([
      "Hi Test, thanks for staying at Gransäng Loft House! If you have a moment, we'd love to hear how it went.",
      'Tell us about your stay: https://app.example/feedback-gate?request_id=abc',
      'Thank you,\nGransäng Loft House',
      'Already left a review? https://app.example/already-reviewed?request_id=abc\nUnsubscribe: https://app.example/unsubscribe?request_id=abc',
    ].join('\n\n'));
    expect(parse(html).body.textContent).toContain('Thank you,');
  });

  it('marks a reminder in the subject only', () => {
    const { subject, text } = composeInviteEmail({ ...base, reminder: true });

    expect(subject).toBe('Reminder: How was your stay at Gransäng Loft House?');
    expect(text.startsWith('Hi Test,')).toBe(true);
  });

  it("keeps the owner's own sign-off instead of adding a second one", () => {
    const { text } = composeInviteEmail({ ...base, template: 'Hi {firstName}!\n\n{reviewLink}\n\nWarmly, Sam' });

    expect(text).toContain('Warmly, Sam');
    expect(text).not.toContain('Thank you,');
    expect(text.indexOf('Tell us about your stay:')).toBeLessThan(text.indexOf('Warmly, Sam'));
  });

  it('keeps a sentence whole when the owner put the link in the middle of it', () => {
    const { text, html } = composeInviteEmail({ ...base, template: 'Please use {reviewLink} to tell us about {locationName}.' });

    expect(text).toContain(`Please use ${base.reviewUrl} to tell us about Gransäng Loft House.`);
    expect(parse(html).body.textContent).toContain('Please use this link to tell us about Gransäng Loft House.');
    expect(links(html)[0]).toEqual(['this link', base.reviewUrl]);
    expect(links(html)[1]).toEqual(['Tell us about your stay', base.reviewUrl]);
  });

  it('still offers the button when the template has no link', () => {
    const { html } = composeInviteEmail({ ...base, template: 'Thanks for staying, {firstName}.' });

    expect(links(html)[0]).toEqual(['Tell us about your stay', base.reviewUrl]);
  });

  it('shows names exactly as typed, never as markup', () => {
    const { html } = composeInviteEmail({ ...base, firstName: '<a href="https://evil.example">$&' });

    expect(links(html)).toHaveLength(3);
    expect(parse(html).body.textContent).toContain('<a href="https://evil.example">$&');
  });
});

describe('the sender name', () => {
  it('is the property, via ReviewSail, on the configured address', () => {
    expect(inviteSender('Gransäng Loft House', 'hello@example.com'))
      .toBe('"Gransäng Loft House via ReviewSail" <hello@example.com>');
  });

  it('cannot be used to change the address', () => {
    expect(inviteSender('Inn" <other@example.com>,\r\nBcc: x', 'ReviewSail <hello@example.com>'))
      .toBe('"Inn other@example.com, Bcc: x via ReviewSail" <hello@example.com>');
  });

  it('falls back to the bare address without a property name', () => {
    expect(inviteSender('  ', 'hello@example.com')).toBe('hello@example.com');
  });
});

describe('where a guest reply goes', () => {
  it('is the host contact email', () => {
    expect(replyToAddress('  host.name+stay@example.co.uk ')).toBe('host.name+stay@example.co.uk');
  });

  // The email provider rejects the whole message for a bad reply address, and a
  // rejected invite is never retried, so anything doubtful is left out.
  it.each([null, undefined, '', 'not an email', 'host@localhost', 'a@example.com, b@example.com',
    'Host <host@example.com>', 'host..name@example.com', '.host@example.com', 'host@example..com',
    'host@example.com\r\nBcc: x@example.com'])('is left out for %j', value => {
    expect(replyToAddress(value)).toBeUndefined();
  });

  const message = { locationName: 'Gransäng Loft House', fromEmail: 'hello@example.com',
    to: 'guest@example.com', subject: 'Hello', text: 'Hi' };

  it('is on the message handed to the email provider', () => {
    expect(JSON.parse(JSON.stringify(guestEmail({ ...message, contactEmail: 'host@example.com', html: '<p>Hi</p>' })))).toEqual({
      from: '"Gransäng Loft House via ReviewSail" <hello@example.com>',
      to: 'guest@example.com', subject: 'Hello', text: 'Hi', html: '<p>Hi</p>', reply_to: 'host@example.com',
    });
  });

  it('is not sent at all when the host has no contact email', () => {
    expect(JSON.parse(JSON.stringify(guestEmail({ ...message, contactEmail: '' })))).not.toHaveProperty('reply_to');
  });
});
