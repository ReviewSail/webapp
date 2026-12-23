// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  CHECKIN_WORDING, channelOrder, checkinText, composeText, fillCheckin, ownCheckinWording, estimateTextCost, guestLanguage, isValidSenderName,
  guestText, sendInOrder, senderNameFor, standardText, textCountry, textSegments, textSender, toE164,
} from '../../supabase/functions/process-reviews/textRules';
import { analyzeSms } from './smsSegments';

describe('toE164', () => {
  it('keeps international numbers and tidies them', () => {
    expect(toE164('+46 70-123 45 67', 'Europe/Stockholm')).toBe('+46701234567');
    expect(toE164('+49 (151) 2345 6789', 'Europe/Stockholm')).toBe('+4915123456789');
  });
  it('reads 00 as the international prefix', () => {
    expect(toE164('0046701234567', 'Europe/Stockholm')).toBe('+46701234567');
  });
  it('reads a Swedish 07 number at a Swedish property', () => {
    expect(toE164('070-123 45 67', 'Europe/Stockholm')).toBe('+46701234567');
  });
  it('reads Norwegian and Danish eight-digit numbers at their own properties', () => {
    expect(toE164('912 34 567', 'Europe/Oslo')).toBe('+4791234567');
    expect(toE164('20 12 34 56', 'Europe/Copenhagen')).toBe('+4520123456');
  });
  it('refuses a national number when the country is unknown', () => {
    expect(toE164('0701234567', 'UTC')).toBeNull();
    expect(toE164('0701234567', null)).toBeNull();
  });
  it('refuses junk and impossible lengths', () => {
    expect(toE164('', 'Europe/Stockholm')).toBeNull();
    expect(toE164('n/a', 'Europe/Stockholm')).toBeNull();
    expect(toE164('+46 12', 'Europe/Stockholm')).toBeNull();
    expect(toE164('+1234567890123456', 'Europe/Stockholm')).toBeNull();
  });
});

describe('textCountry', () => {
  it('allows countries where a sender name works without registration', () => {
    expect(textCountry('+46701234567')?.iso).toBe('SE');
    expect(textCountry('+447700900123')?.iso).toBe('GB');
    expect(textCountry('+4915123456789')?.iso).toBe('DE');
    expect(textCountry('+358401234567')?.iso).toBe('FI');
  });
  it('refuses countries where a name cannot be used or needs registration', () => {
    expect(textCountry('+14155550123')).toBeNull(); // US/Canada
    expect(textCountry('+34612345678')).toBeNull(); // Spain
    expect(textCountry('+33612345678')).toBeNull(); // France
    expect(textCountry('+353871234567')).toBeNull(); // Ireland
    expect(textCountry('+436641234567')).toBeNull(); // Austria
    expect(textCountry('+32471234567')).toBeNull(); // Belgium
    expect(textCountry(null)).toBeNull();
  });
});

describe('guestLanguage', () => {
  it('writes Swedish to Swedish numbers and English to everyone else', () => {
    expect(guestLanguage('+46701234567')).toBe('sv');
    expect(guestLanguage('+4915123456789')).toBe('en');
    expect(guestLanguage(null)).toBe('en');
  });
});

describe('sender name', () => {
  it('accepts up to 11 plain letters, digits and spaces with at least one letter', () => {
    expect(isValidSenderName('Gransang')).toBe(true);
    expect(isValidSenderName('Loft 22')).toBe(true);
    expect(isValidSenderName('Gransäng')).toBe(false);
    expect(isValidSenderName('GransangLoftHouse')).toBe(false);
    expect(isValidSenderName('12345')).toBe(false);
    expect(isValidSenderName('')).toBe(false);
  });
  it('uses the stored name when it is valid', () => {
    expect(senderNameFor('Loft 22', 'Gransäng Loft House')).toBe('Loft 22');
  });
  it('derives one from the property name otherwise', () => {
    expect(senderNameFor(null, 'Gransäng Loft House')).toBe('Gransang')
    expect(senderNameFor('', 'Sjö Stugan')).toBe('Sjo Stugan');
    expect(senderNameFor(null, 'Österåkersvägens Gästhus')).toBe('Osterakersv');
    expect(senderNameFor(null, '★★★')).toBe('Your host');
  });
});

describe('channelOrder', () => {
  it('texts first for the ask and the check-ins, emails first for the reminder', () => {
    expect(channelOrder('initial')).toEqual(['sms', 'email']);
    expect(channelOrder('arrival')).toEqual(['sms', 'email']);
    expect(channelOrder('midstay')).toEqual(['sms', 'email']);
    expect(channelOrder('reminder')).toEqual(['email', 'sms']);
  });
});

describe('composeText', () => {
  const base = {
    firstName: 'Anna', locationName: 'Gransäng Loft House',
    reviewLink: 'reviewsail.com/r/K7pQ2xMa9Z',
  };

  it('writes the standard ask in Swedish to a Swedish guest, in one segment', () => {
    const text = composeText({ ...base, kind: 'initial', stored: null, language: 'sv' });
    expect(text).toBe('Hej Anna! Tack för att du bodde på Gransäng Loft House. Hur var det? '
      + 'reviewsail.com/r/K7pQ2xMa9Z Avsluta sms via länken');
    expect(textSegments(text)).toBe(1);
  });

  it('writes the standard ask in English to anyone else', () => {
    const text = composeText({ ...base, kind: 'initial', stored: null, language: 'en' });
    expect(text).toBe('Hi Anna, thanks for staying at Gransäng Loft House! How was it? '
      + 'reviewsail.com/r/K7pQ2xMa9Z Stop texts via the link');
    expect(textSegments(text)).toBe(1);
  });

  it('treats the old English wording with Reply STOP as standard', () => {
    const old = 'Hi {firstName}, thanks for staying at {locationName}! How did we do? {reviewLink} Reply STOP to opt out';
    expect(composeText({ ...base, kind: 'initial', stored: old, language: 'sv' }))
      .toMatch(/^Hej Anna! Tack/);
  });

  it('keeps an owner’s own wording as written', () => {
    const own = 'Hallå {firstName}, tack! {reviewLink}';
    expect(composeText({ ...base, kind: 'initial', stored: own, language: 'en' }))
      .toBe('Hallå Anna, tack! reviewsail.com/r/K7pQ2xMa9Z');
  });

  it('reads well without a first name', () => {
    expect(composeText({ ...base, firstName: '', kind: 'initial', stored: null, language: 'sv' }))
      .toMatch(/^Hej! Tack/);
    expect(composeText({ ...base, firstName: '', kind: 'initial', stored: null, language: 'en' }))
      .toMatch(/^Hi there, thanks/);
  });

  it('puts a stop link in the Google text, whose link leaves for Google', () => {
    const text = composeText({
      ...base, kind: 'google', stored: null, language: 'en',
      reviewLink: 'reviewsail.com/r/G4wN8tRb2H',
      stopLink: 'reviewsail.com/r/S9dV3kPq6M',
    });
    expect(text).toContain('reviewsail.com/r/S9dV3kPq6M');
    expect(text).toContain('Google Maps');
    // Two short links still fit one text; two long ones took two.
    expect(textSegments(text)).toBe(1);
    expect(textSegments(composeText({
      ...base, kind: 'google', stored: null, language: 'sv',
      reviewLink: 'reviewsail.com/r/G4wN8tRb2H', stopLink: 'reviewsail.com/r/S9dV3kPq6M',
    }))).toBe(1);
  });

  it('asks the check-in question in the guest’s language', () => {
    const text = composeText({
      ...base, kind: 'checkin', stored: null, language: 'sv', question: 'first_night',
      reviewLink: 'reviewsail.com/r/C2mX7aTe5J',
    });
    expect(text).toContain('Hur var första natten?');
    expect(text).toContain('Avsluta sms via länken');
  });

  it('keeps every standard wording plain enough for one-alphabet texts', () => {
    for (const language of ['en', 'sv'] as const) {
      for (const kind of ['initial', 'reminder', 'google', 'checkin'] as const) {
        expect(analyzeSms(standardText(kind, language)).encoding).toBe('GSM-7');
      }
    }
  });
});

describe('textSegments', () => {
  it('agrees with the Settings counter', () => {
    for (const text of ['Hej', 'x'.repeat(160), 'x'.repeat(161), 'Hej 😀', 'å'.repeat(200), '€'.repeat(90)]) {
      expect(textSegments(text)).toBe(analyzeSms(text).segments);
    }
  });
});

describe('estimateTextCost', () => {
  it('prices per segment from the country rate', () => {
    expect(estimateTextCost('SE', 1)).toBe(0.0646);
    expect(estimateTextCost('SE', 2)).toBe(0.1292);
  });
  it('gives nothing for a country without a rate', () => {
    expect(estimateTextCost('US', 1)).toBeNull();
  });
});

describe('sendInOrder', () => {
  type O = { status: 'accepted' | 'failed' | 'skipped' | 'configuration_error'; reason?: string; reused?: boolean; recordingFailed?: boolean };
  const run = async (order: ('sms' | 'email')[], outcomes: Record<string, O>) => {
    const tried: string[] = [];
    const result = await sendInOrder<O>(order, async channel => { tried.push(channel); return outcomes[channel]; });
    return { tried, result };
  };

  it('never sends by the other channel when the same message already reached this guest today', async () => {
    const { tried, result } = await run(['sms', 'email'], { sms: { status: 'skipped', reason: 'duplicate_recent' }, email: { status: 'accepted' } });
    expect(tried).toEqual(['sms']);
    expect(result.email).toEqual({ status: 'skipped', reason: 'not_needed' });
  });

  it('stops at the first accepted channel and never sends the second', async () => {
    const { tried, result } = await run(['sms', 'email'], { sms: { status: 'accepted' }, email: { status: 'accepted' } });
    expect(tried).toEqual(['sms']);
    expect(result.email).toEqual({ status: 'skipped', reason: 'not_needed' });
  });

  it('falls back to email when the number cannot be texted or the provider refused', async () => {
    for (const sms of [{ status: 'skipped', reason: 'cannot_text_number' }, { status: 'failed', reason: 'provider_rejected' }, { status: 'failed', reason: 'provider_unavailable' },
      { status: 'skipped', reason: 'missing_destination' }, { status: 'configuration_error' }, { status: 'failed', reason: 'delivery_failed' },
      { status: 'skipped', reason: 'texts_need_paid_plan' }, { status: 'skipped', reason: 'texts_today' },
      { status: 'skipped', reason: 'texts_month' }, { status: 'skipped', reason: 'text_too_long' }] as O[]) {
      const { tried } = await run(['sms', 'email'], { sms, email: { status: 'accepted' } });
      expect(tried).toEqual(['sms', 'email']);
    }
  });

  it('does not text instead of an email that waits for tomorrow', async () => {
    const { tried } = await run(['email', 'sms'], { email: { status: 'skipped', reason: 'emails_today' }, sms: { status: 'accepted' } });
    expect(tried).toEqual(['email']);
  });

  it('never falls back when the first message may already have gone', async () => {
    for (const sms of [{ status: 'failed', reason: 'outcome_unknown' }, { status: 'failed', reason: 'claim_unavailable' },
      { status: 'failed', reason: 'previous_attempt_requires_review' }, { status: 'accepted', recordingFailed: true },
      { status: 'skipped', reason: 'phone_opted_out' }] as O[]) {
      const { tried } = await run(['sms', 'email'], { sms, email: { status: 'accepted' } });
      expect(tried).toEqual(['sms']);
    }
  });
});

describe('the standard check-in text', () => {
  // A real link: reviewsail.com/r/ and a 10-character code.
  const link = 'reviewsail.com/r/C2mX7aTe5J';
  const checkin = (language: 'en' | 'sv', question: 'arrival' | 'first_night' | 'general', firstName = 'Anna') =>
    composeText({ kind: 'checkin', stored: null, language, firstName, locationName: 'Gransäng Loft House', reviewLink: link, question });
  it('fits in one text with a real link, in both languages, for every question', () => {
    for (const language of ['en', 'sv'] as const) {
      for (const question of ['arrival', 'first_night', 'general'] as const) {
        expect(textSegments(checkin(language, question, 'Christopher'))).toBe(1);
      }
    }
  });
  it('greets the guest, then asks the question', () => {
    expect(checkin('en', 'arrival')).toBe(`Hi Anna! How are you settling in? Need anything? Ask your host: ${link} Stop texts via the link`);
    expect(checkin('sv', 'first_night')).toBe(`Hej Anna! Hur var första natten? Behöver ni något? Fråga värden: ${link} Avsluta sms via länken`);
  });
  it('fits the host’s default wording in one text too, once the link is added', () => {
    const text = checkinText({ own: CHECKIN_WORDING, language: 'en', firstName: 'Christopher', locationName: 'Gransäng Loft House', question: 'first_night', link });
    expect(textSegments(text)).toBe(1);
  });
});

describe('the check-in in the host’s own words', () => {
  it('counts blank or unchanged wording as the standard one', () => {
    expect(ownCheckinWording(null)).toBeNull();
    expect(ownCheckinWording('  ')).toBeNull();
    expect(ownCheckinWording(CHECKIN_WORDING)).toBeNull();
    // The earlier default, as Settings may have stored it: still the default,
    // so a Swedish guest still gets the Swedish check-in.
    expect(ownCheckinWording('Hi {firstName}! {question} If you need anything at {locationName}, your host is a tap away.')).toBeNull();
    expect(ownCheckinWording(' Hej {firstName}! ')).toBe('Hej {firstName}!');
  });
  it('fills in the guest, the property and the question', () => {
    expect(fillCheckin(CHECKIN_WORDING, { firstName: 'Anna', locationName: 'Gransäng Loft House', question: 'arrival' }))
      .toBe('Hi Anna! How are you settling in? Need anything? Ask your host.');
    expect(fillCheckin('{question} Ring oss.', { firstName: '', locationName: 'X', question: 'first_night' }))
      .toBe('How was your first night? Ring oss.');
  });
  it('adds the link and how to stop texts, in the guest’s language', () => {
    const text = (language: 'en' | 'sv') => checkinText({ own: 'Hej {firstName}! {question}', language,
      firstName: 'Anna', locationName: 'X', question: 'general', link: 'https://r.example/h/abc' });
    expect(text('en')).toBe('Hej Anna! How is your stay going? https://r.example/h/abc Stop texts via the link');
    expect(text('sv')).toBe('Hej Anna! How is your stay going? https://r.example/h/abc Avsluta sms via länken');
  });
});

describe('who a text comes from', () => {
  const property = { name: 'Gransäng Loft House', sms_sender_name: 'Gransang LH' };
  const approval = { sender_name: 'Gransang LH', property_name: 'Gransäng Loft House', state: 'approved' };
  it('is the sender name ReviewSail approved for this property', () => {
    expect(textSender({ ...property, sender_approvals: approval })).toBe('Gransang LH');
    expect(textSender({ ...property, sender_approvals: [approval] })).toBe('Gransang LH');
  });
  it('is ReviewSail for anything else', () => {
    for (const sender_approvals of [undefined, null, [], { ...approval, state: 'waiting' }, { ...approval, state: 'refused' },
      // Approved for another sender name or another property name.
      { ...approval, sender_name: 'PostNord' }, { ...approval, property_name: 'PostNord' }]) {
      expect(textSender({ ...property, sender_approvals })).toBe('ReviewSail');
    }
    // Never a name made from the property's own.
    expect(textSender({ name: 'PostNord', sms_sender_name: null, sender_approvals: null })).toBe('ReviewSail');
    expect(textSender({ name: 'PostNord', sms_sender_name: null, sender_approvals: { ...approval, sender_name: '', property_name: 'PostNord' } })).toBe('ReviewSail');
  });
});

describe('the text a guest gets', () => {
  const link = 'reviewsail.com/r/K7pQ2xMa9Z';
  const text = (over: Partial<Parameters<typeof guestText>[0]> = {}) => guestText({
    kind: 'initial', own: null, language: 'en', firstName: 'Anna', locationName: 'Gransäng Loft House', sender: 'Gransang LH', reviewLink: link, ...over,
  });

  it('is the host’s own wording, or the standard one', () => {
    expect(text({ own: 'Hallå {firstName}, tack! {reviewLink}' })).toBe(`Hallå Anna, tack! ${link}`);
    expect(text()).toBe(`Hi Anna, thanks for staying at Gransäng Loft House! How was it? ${link} Stop texts via the link`);
    expect(text({ kind: 'checkin', question: 'arrival', own: 'Hej {firstName}! {question}' }))
      .toBe(`Hej Anna! How are you settling in? ${link} Stop texts via the link`);
  });
  it('says which property it is about when ReviewSail is the sender', () => {
    expect(text({ kind: 'checkin', question: 'arrival', sender: 'ReviewSail' }))
      .toBe(`Gransäng Loft House: Hi Anna! How are you settling in? Need anything? Ask your host: ${link} Stop texts via the link`);
    expect(text({ own: 'Tack! {reviewLink}', sender: 'ReviewSail' })).toBe(`Gransäng Loft House: Tack! ${link}`);
    expect(text({ sender: 'ReviewSail' })).toMatch(/^Hi Anna, thanks for staying at Gransäng Loft House!/);
  });
  it('is the standard one when names turn the host’s wording into an address', () => {
    expect(text({ own: 'Se {firstName}com {reviewLink}', firstName: 'evil.' })).toMatch(/thanks for staying/);
    expect(text({ kind: 'checkin', question: 'arrival', own: 'Se {locationName}com', locationName: 'Evil.' })).toMatch(/^Hi Anna! How are you settling in\?/);
  });
  it('is the standard one when plain letters would turn the host’s wording into an address', () => {
    expect(text({ own: `${'Tack för att du bodde hos oss. '.repeat(5)}evil.😀com {reviewLink}` })).toMatch(/^Hi Anna, thanks for staying/);
  });
  it('never costs more than two texts', () => {
    // An emoji makes a text count at 70 characters instead of 160: it goes first.
    const own = `${'Tack för att du bodde hos oss. '.repeat(6)}😀 {reviewLink}`;
    expect(textSegments(own)).toBeGreaterThan(2);
    const plain = text({ own })!;
    expect(plain).toContain('Tack för att du bodde hos oss.');
    expect(plain).not.toContain('😀');
    expect(textSegments(plain)).toBe(2);
    // Too long in any alphabet: the standard wording instead.
    expect(text({ own: `${'a'.repeat(310)} {reviewLink}` })).toMatch(/^Hi Anna, thanks for staying/);
    // Letters outside the plain alphabet are kept while they fit.
    expect(text({ firstName: 'Łukasz' })).toMatch(/^Hi Łukasz, /);
    const long = text({ firstName: 'Łukasz', locationName: 'Ł'.repeat(1) + 'a'.repeat(70) })!;
    expect(textSegments(long)).toBeLessThanOrEqual(2);
    expect(long).toMatch(/^Hi Lukasz, /);
  });
  it('is nothing when no wording fits, so the guest is emailed', () => {
    expect(text({ locationName: '海'.repeat(80) })).toBeNull();
  });
  it('greets a guest whose name has no plain letters all the same', () => {
    expect(text({ firstName: '花'.repeat(40), locationName: 'a'.repeat(70) })).toMatch(/^Hi there, thanks/);
  });
  it('turns typed quotes and dashes into plain ones rather than dropping them', () => {
    expect(text({ own: `${'Tack för att du bodde hos oss. '.repeat(5)}It’s “nice” – bye… {reviewLink}` }))
      .toContain('It\'s "nice" - bye... ');
  });
});
