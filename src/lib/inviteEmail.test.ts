import { describe, expect, it, vi } from 'vitest';
import {
  composeCheckinEmail, composeInviteEmail, composeShareEmail, EMAIL_WORDING, followUpKind, guestEmail, inviteEmailWords,
  inviteSender, publicReviewUrl, replyToAddress, secondTextTemplate, storedPhotoUrl,
} from '../../supabase/functions/process-reviews/inviteEmail';
import { DEFAULT_TEMPLATES } from '../context/ReviewSailContext';

// The app's default wording lives beside the database client, which needs real settings.
vi.mock('../integrations/supabase/client', () => ({ supabase: {} }));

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

  it('uses the standard wording when names turn the host’s own into an address', () => {
    const standard = composeInviteEmail({ ...base, firstName: 'evil.' });
    for (const template of ['See {firstName}com {reviewLink}', 'Hello {firstName}{lastName}! {reviewLink}']) {
      expect(composeInviteEmail({ ...base, template, firstName: 'evil.', lastName: 'com' })).toEqual(standard);
    }
    expect(composeInviteEmail({ ...base, template: 'Thanks {firstName}! {reviewLink}' }).text).toContain('Thanks Test!');
  });

  it('greets a guest with no name without a gap', () => {
    const { text } = composeInviteEmail({ ...base, firstName: '', lastName: '' });
    expect(text).toMatch(/^Hi, thanks for staying at Gransäng Loft House!/);
  });

  it('uses the ReviewSail blues, with a solid blue where a mail app drops gradients', () => {
    const button = parse(composeInviteEmail(base).html).querySelector('a')!.getAttribute('style');

    expect(button).toContain('background-color:#0071c2');
    expect(button).toContain('background-image:linear-gradient(105deg,#65baf2 0%,#0071c2 65%,#004aa4 100%)');
  });

  it('reads as a letter from the property', () => {
    const { subject, text, html } = composeInviteEmail(base);

    // Short, so it fits on one line; the sender already names the property.
    expect(subject).toBe('How was your stay?');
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

    expect(subject).toBe('Reminder: how was your stay?');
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

describe('the property photo in emails', () => {
  const photoUrl = 'https://project.example/storage/v1/object/public/property-photos/abc/house.jpg';

  it('opens the invite with the photo', () => {
    const body = parse(composeInviteEmail({ ...base, photoUrl }).html).body;
    const image = body.querySelector('img')!;
    expect(image.getAttribute('src')).toBe(photoUrl);
    expect(image.getAttribute('alt')).toBe('Photo of Gransäng Loft House');
    expect(body.firstElementChild!.firstElementChild!.contains(image)).toBe(true);
  });

  it('has no picture when the property has none', () => {
    expect(parse(composeInviteEmail(base).html).querySelector('img')).toBeNull();
  });

  it('builds the public address from the stored path, and ignores anything unexpected', () => {
    const path = '11111111-2222-3333-4444-555555555555/abc-1.jpg';
    expect(storedPhotoUrl('https://project.example/', path))
      .toBe('https://project.example/storage/v1/object/public/property-photos/' + path);
    expect(storedPhotoUrl('https://project.example', null)).toBeUndefined();
    expect(storedPhotoUrl('https://project.example', '../secret.png')).toBeUndefined();
  });
});

describe('the check-in email', () => {
  const checkin = {
    firstName: 'Test', locationName: 'Gransäng Loft House', question: 'How are you settling in?',
    helpUrl: 'https://app.example/help/stay/abc',
  };

  it('asks one question and has one button to reach the host', () => {
    const { subject, html, text } = composeCheckinEmail(checkin);
    expect(subject).toBe('How’s your stay?');
    expect(links(html)).toEqual([['Message your host', checkin.helpUrl]]);
    expect(parse(html).body.textContent).toContain('How are you settling in?');
    expect(parse(html).body.textContent).not.toContain('https://');
    expect(text).toBe([
      'Hi Test,',
      'How are you settling in?',
      'If you need anything at Gransäng Loft House, your host is a tap away.',
      'Message your host: https://app.example/help/stay/abc',
    ].join('\n\n'));
  });

  it('shows the photo, a friendly greeting without a name, and names as typed', () => {
    const { html, text } = composeCheckinEmail({
      ...checkin, firstName: '', locationName: '<b>Loft</b>', photoUrl: 'https://project.example/a.jpg',
    });
    expect(text.startsWith('Hi there,')).toBe(true);
    expect(parse(html).querySelector('img')!.getAttribute('src')).toBe('https://project.example/a.jpg');
    expect(parse(html).querySelector('b')).toBeNull();
  });
});

describe('what a guest gets after the first message', () => {
  const googleUrl = 'https://maps.app.goo.gl/abc';

  it.each(['sent', 'clicked', 'private_feedback'])(
    'reminds about Google where there is a link, whatever the guest rated or wrote (%s)',
    (status) => {
      expect(followUpKind({ status, googleUrl, clicked: false })).toBe('google');
    },
  );

  it('does not remind a guest who already tapped a Google button', () => {
    for (const status of ['sent', 'clicked', 'private_feedback']) {
      expect(followUpKind({ status, googleUrl, clicked: true })).toBeNull();
    }
  });

  it.each(['pending', 'opted_out', 'already_reviewed', 'expired'])(
    'sends nothing to a request marked %s',
    (status) => {
      expect(followUpKind({ status, googleUrl, clicked: false })).toBeNull();
      expect(followUpKind({ status, clicked: false })).toBeNull();
    },
  );

  it('only reminds the silent where there is no link', () => {
    expect(followUpKind({ status: 'sent', clicked: false })).toBe('reminder');
    expect(followUpKind({ status: 'sent', clicked: true })).toBeNull();
    expect(followUpKind({ status: 'private_feedback', clicked: false })).toBeNull();
  });

  it('accepts only a Google review link', () => {
    expect(publicReviewUrl(` ${googleUrl} `)).toBe(googleUrl);
    for (const bad of ['', null, undefined, 'http://maps.example/x', 'javascript:alert(1)', 'https://user:pass@www.google.com/maps', 'https://evil.example/login', 'maps.google.com']) {
      expect(publicReviewUrl(bad)).toBeUndefined();
    }
  });
});

describe('the Google invitation email', () => {
  const share = {
    firstName: 'Test',
    locationName: 'Gransäng Loft House',
    googleUrl: 'https://maps.app.goo.gl/abc',
    alreadyReviewedUrl: base.alreadyReviewedUrl,
    unsubscribeUrl: base.unsubscribeUrl,
  };

  it('has one button straight to Google Maps and two small footer links', () => {
    const { subject, html } = composeShareEmail(share);

    expect(subject).toBe('Help the next guest');
    expect(links(html)).toEqual([
      ['Review us on Google Maps', share.googleUrl],
      ['Already left a review?', share.alreadyReviewedUrl],
      ['Unsubscribe', share.unsubscribeUrl],
    ]);
    expect(parse(html).body.textContent).not.toContain('https://');
  });

  it('asks for an honest account, with the same words for everyone', () => {
    const { text, html } = composeShareEmail(share);

    expect(text).toBe([
      'Hi Test,',
      'Help the next guest',
      'Tell them honestly how your stay at Gransäng Loft House was.',
      'Review us on Google Maps: https://maps.app.goo.gl/abc',
      'Already left a review? https://app.example/already-reviewed?request_id=abc\nUnsubscribe: https://app.example/unsubscribe?request_id=abc',
    ].join('\n\n'));
    expect(parse(html).body.textContent).not.toMatch(/star|loved|enjoyed|great/i);
  });

  it('shows the photo and keeps names as plain words', () => {
    const { html } = composeShareEmail({ ...share, firstName: '', locationName: 'A <b> & B', photoUrl: 'https://x.invalid/p.jpg' });

    expect(parse(html).querySelector('img')!.getAttribute('src')).toBe('https://x.invalid/p.jpg');
    expect(parse(html).querySelector('b')).toBeNull();
    expect(parse(html).body.textContent).toContain('Hi there,');
  });
});

it('leaves "Already left a review?" out of a first email that asks for no review', () => {
  const { text, html } = composeInviteEmail({ ...base, alreadyReviewedUrl: undefined });

  expect(links(html)).toEqual([
    ['Tell us about your stay', base.reviewUrl],
    ['Unsubscribe', base.unsubscribeUrl],
  ]);
  expect(text).not.toContain('Already left a review?');
  expect(text.endsWith(`Unsubscribe: ${base.unsubscribeUrl}`)).toBe(true);
});

describe('the second text message', () => {
  const custom = 'Hej {firstName}! {reviewLink}';

  it('swaps the standard wording to match what the message is for', () => {
    for (const stored of [DEFAULT_TEMPLATES.sms_reminder, DEFAULT_TEMPLATES.sms_google]) {
      expect(secondTextTemplate(stored, true)).toBe(DEFAULT_TEMPLATES.sms_google);
      expect(secondTextTemplate(stored, false)).toBe(DEFAULT_TEMPLATES.sms_reminder);
    }
  });

  it("keeps the owner's own wording", () => {
    expect(secondTextTemplate(custom, true)).toBe(custom);
    expect(secondTextTemplate(custom, false)).toBe(custom);
  });

  it('stays a single plain text segment for a typical guest', () => {
    const message = DEFAULT_TEMPLATES.sms_google
      .replace('{firstName}', 'Christopher')
      .replace('{locationName}', 'Gransäng Loft House')
      .replace('{reviewLink}', 'https://maps.app.goo.gl/AbCdEfGhIjKlMnOp7');
    expect(message.length).toBeLessThanOrEqual(160);
  });
});

describe('a check-in in the host’s own words', () => {
  it('shows their words above the button instead of the standard ones', () => {
    const { html, text } = composeCheckinEmail({
      firstName: 'Anna', locationName: 'Gransäng Loft House', question: 'How are you settling in?',
      helpUrl: 'https://app.example/help/stay/abc', ownWords: 'Hej Anna! Välkommen.\n\nRing om något saknas.',
    });
    expect(text).toBe(['Hej Anna! Välkommen.', 'Ring om något saknas.', 'Message your host: https://app.example/help/stay/abc'].join('\n\n'));
    const body = new DOMParser().parseFromString(html, 'text/html').body.textContent || '';
    expect(body).toContain('Ring om något saknas.');
    expect(body).not.toContain('your host is a tap away');
    expect(html).toContain('Message your host');
  });
});

// Settings → Messages previews the email from these words, so they must be the email's own.
describe('the words around the invite button', () => {
  it.each([
    DEFAULT_TEMPLATE,
    'Hi {firstName}, tell us at {reviewLink} how it went.',
    'Hej {firstName}! {reviewLink}\n\nVarma hälsningar,\nAnna',
    'No link at all, {firstName}.',
  ])('match the email for %j', (template) => {
    const { intro, signOff } = inviteEmailWords(template, base);
    const { text } = composeInviteEmail({ ...base, template });
    expect(text.startsWith(intro.replace('{reviewLink}', base.reviewUrl))).toBe(true);
    expect(text).toContain(`\n\n${signOff}\n\n`);
  });

  it('is the standard wording the app starts a property with', () => {
    expect(EMAIL_WORDING).toBe(DEFAULT_TEMPLATE);
    expect(DEFAULT_TEMPLATES.email).toBe(EMAIL_WORDING);
  });
});
