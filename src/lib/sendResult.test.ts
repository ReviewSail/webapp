// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { SINGLE_SEND_ERRORS, unsuccessfulStatus } from '../../supabase/functions/process-reviews/sendResult';

const notNeeded = { status: 'skipped', reason: 'not_needed' } as const;

describe('what a send that reached nobody is called', () => {
  it('puts a recording failure first: a provider may have taken the message', () => {
    expect(unsuccessfulStatus({
      sms: { status: 'failed', reason: 'outcome_unknown', recordingFailed: true },
      email: notNeeded,
    })).toBe('recording_failed');
  });

  it('holds a send whose earlier attempt needs review', () => {
    expect(unsuccessfulStatus({
      sms: { status: 'skipped', reason: 'missing_destination' },
      email: { status: 'failed', reason: 'previous_attempt_requires_review' },
    })).toBe('send_held');
  });

  it('calls an unconfirmed provider answer a failed send', () => {
    expect(unsuccessfulStatus({
      sms: { status: 'skipped', reason: 'missing_destination' },
      email: { status: 'failed', reason: 'outcome_unknown' },
    })).toBe('send_failed');
  });

  it('says a message refused for now can be sent again, unless it may have gone the other way', () => {
    const refused = { status: 'failed', reason: 'provider_unavailable' } as const;
    const status = unsuccessfulStatus({ sms: { status: 'skipped', reason: 'missing_destination' }, email: refused });
    expect(status).toBe('try_later');
    expect(SINGLE_SEND_ERRORS[status]).toBe('Nothing was sent: the sending service isn’t taking messages right now. Try again in an hour.');
    expect(unsuccessfulStatus({ sms: refused, email: { status: 'failed', reason: 'outcome_unknown' } })).toBe('send_failed');
    expect(unsuccessfulStatus({ sms: refused, email: { status: 'failed', reason: 'provider_rejected' } })).toBe('try_later');
  });

  it('tells the owner the day’s test emails are used up, not to check provider logs', () => {
    // An "Email me a test" stay has no phone, so the text is skipped and the
    // database refuses the email claim once 3 tests went in 24 hours.
    const status = unsuccessfulStatus({
      sms: { status: 'skipped', reason: 'missing_destination' },
      email: { status: 'failed', reason: 'test_limit' },
    });
    expect(status).toBe('test_limit');
    expect(SINGLE_SEND_ERRORS[status]).toBe('You’ve sent 3 test emails today. You can send another tomorrow.');
  });

  it('says which limit stopped a send, and that a paid plan is what texts need', () => {
    const missing = { status: 'skipped', reason: 'missing_destination' } as const;
    const said = (sms: string | null, email: string | null) => SINGLE_SEND_ERRORS[unsuccessfulStatus({
      sms: sms ? { status: 'skipped', reason: sms } : missing, email: email ? { status: 'skipped', reason: email } : missing,
    })];
    expect(said('missing_destination', 'emails_today')).toMatch(/email limit/);
    expect(said('texts_today', 'emails_today')).toMatch(/email limit/);
    expect(said('texts_today', null)).toMatch(/text limit.*no email address/);
    expect(said('texts_month', null)).toMatch(/text limit.*no email address/);
    expect(said('texts_need_paid_plan', null)).toMatch(/paid plan.*no email address/);
    expect(said('text_too_long', null)).toMatch(/too long/);
    for (const email of ['all_emails_today', 'all_trial_emails_today']) {
      expect(said('all_texts_today', email)).toBe('Nothing was sent: ReviewSail has reached its own limit for today. Try again tomorrow.');
    }
    for (const text of ['all_texts_today', 'all_texts_month']) expect(said(text, null)).toMatch(/texts are paused.*no email address/);
  });

  it('says the invite already went another way, not to check provider logs', () => {
    const status = unsuccessfulStatus({ sms: { status: 'failed', reason: 'another_channel_attempted' }, email: notNeeded });
    expect(SINGLE_SEND_ERRORS[status]).toMatch(/already sent.*other contact/);
  });

  it('puts a provider’s refusal before a limit that only moved the message to email', () => {
    expect(unsuccessfulStatus({
      sms: { status: 'skipped', reason: 'texts_today' }, email: { status: 'failed', reason: 'provider_rejected' },
    })).toBe('send_failed');
  });
});
