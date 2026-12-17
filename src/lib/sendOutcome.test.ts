import { describe, expect, it } from 'vitest';
import { readSendOutcome } from './sendOutcome';

describe('provider acceptance contract', () => {
  it.each([null, {}, { success: true }, { success: true, results: [] }])('rejects missing results: %j', data => {
    expect(readSendOutcome(data, 'a').success).toBe(false);
  });
  it('rejects a different request even if a provider accepted it', () => {
    expect(readSendOutcome({ success: true, results: [{ id: 'b', status: 'sent', channels: { email: { status: 'accepted', providerId: 'id' } } }] }, 'a').success).toBe(false);
  });
  it('reports partial acceptance honestly', () => {
    const result = readSendOutcome({ success: true, results: [{ id: 'a', status: 'sent', channels: {
      email: { status: 'accepted', providerId: 'id' }, sms: { status: 'configuration_error', reason: 'missing_credentials' },
    } }] }, 'a');
    expect(result.success).toBe(true);
    expect(result.partial).toBe(true);
    expect(result.message).toContain('SMS: missing credentials');
  });
  it('rejects persistence failure after provider acceptance', () => {
    expect(readSendOutcome({ success: false, error: 'Do not resend', results: [{ id: 'a', status: 'recording_failed', channels: { email: { status: 'accepted', providerId: 'id' } } }] }, 'a')).toEqual({ success: false, error: 'Do not resend' });
  });
  it('says plainly when the day’s test emails are used up', () => {
    expect(readSendOutcome({ success: true, results: [{ id: 'a', status: 'send_skipped', channels: { email: { status: 'skipped', reason: 'test_limit' } } }] }, 'a'))
      .toEqual({ success: false, error: 'You’ve sent 3 test emails today. You can send another tomorrow.' });
  });
  it('says plainly when sending needs a plan', () => {
    expect(readSendOutcome({ success: true, results: [{ id: 'a', status: 'billing_blocked' }] }, 'a'))
      .toEqual({ success: false, error: 'Sending needs an active plan.' });
  });
  it('says in plain words why a message went by email instead of text', () => {
    const said = (reason: string) => readSendOutcome({ success: true, results: [{ id: 'a', status: 'sent', channels: {
      email: { status: 'accepted', providerId: 'id' }, sms: { status: 'skipped', reason },
    } }] }, 'a').message;
    expect(said('texts_need_paid_plan')).toContain('SMS: texts need a paid plan.');
    expect(said('texts_today')).toContain('SMS: text limit for 24 hours reached.');
    expect(said('texts_month')).toContain('SMS: text limit for 30 days reached.');
    expect(said('all_texts_today')).toContain('SMS: texts are paused.');
    expect(said('all_texts_month')).toContain('SMS: texts are paused.');
  });
});
