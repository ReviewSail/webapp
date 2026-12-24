// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { composeOperatorNotice, sendOperatorNotice } from '../../supabase/functions/owner-feedback-alerts/operatorNotices';

const config = { resendKey: 'test-key', from: 'alerts@example.invalid' };
const about = { hostEmail: 'host@example.invalid', accountId: 'account-1', property: 'Sea Inn', locationId: 'property-1' };
const senderName = { ...about, kind: 'sender_name', sender: 'Sea Inn 2' };
const claim = { ...senderName, token: 'token-a', key: 'key-a', email: 'operator@example.invalid' };
const rpc = vi.fn();
const send = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockImplementation(async (name: string) => ({ data: name === 'claim_operator_notice_v1' ? claim : true, error: null }));
  send.mockResolvedValue(new Response(JSON.stringify({ id: 'provider-1' }), { status: 200 }));
});

describe('what ReviewSail is emailed', () => {
  it('asks about a sender name, and says exactly how to answer', () => {
    const email = composeOperatorNotice(senderName)!;
    expect(email.subject).toBe('Sender name to approve: Sea Inn 2');
    expect(email.text).toContain('host@example.invalid wants texts to guests of “Sea Inn” to come from “Sea Inn 2”.');
    expect(email.text).toContain('Until you answer, this property’s texts come from “ReviewSail”.');
    expect(email.text).toContain('Approve the sender name “Sea Inn 2” for “Sea Inn” (property property-1).');
    expect(email.text).toContain('Refuse the sender name “Sea Inn 2” for “Sea Inn” (property property-1).');
  });
  it('flags a reused Google link with both hosts, and says the new one was not told', () => {
    const email = composeOperatorNotice({ ...about, kind: 'same_review_link', others: [{ property: 'Loft', hostEmail: 'first@example.invalid' }, { property: 'Loft 2' }] })!;
    expect(email.subject).toBe('Two accounts use the same Google review link');
    expect(email.text).toContain('“Sea Inn” (host@example.invalid)');
    expect(email.text).toContain('“Loft” (first@example.invalid), “Loft 2”');
    expect(email.text).toContain('Neither host has been told, and their messages keep going.');
  });
  it.each([
    ['emails_today', 'emails in 24 hours', 'wait until there is room'],
    ['texts_today', 'texts in 24 hours', 'email instead'],
    ['texts_month', 'texts in 30 days', 'email instead'],
  ])('says which limit was reached: %s', (limit, words, effect) => {
    const email = composeOperatorNotice({ ...about, property: undefined, locationId: undefined, kind: 'limit_reached', limit })!;
    expect(email.subject).toBe('A host has reached their sending limit');
    expect(email.text).toContain(words);
    expect(email.text).toContain(effect);
    expect(email.text).toContain('account account-1');
  });
  it.each([
    ['all_emails_today', 'guest emails', 'messages wait until there is room'],
    ['all_trial_emails_today', 'emails for accounts without a paid plan', 'messages wait until there is room'],
    ['all_texts_today', 'texts in 24 hours', 'email instead'],
    ['all_texts_month', 'texts in 30 days', 'email instead'],
    ['all_invites_today', 'team invitations', 'try again tomorrow'],
    ['all_drafts_today', 'reply drafts', 'try again tomorrow'],
    ['all_trial_drafts_today', 'reply drafts for free trials', 'Paying hosts are not affected'],
    ['all_notes_today', 'app feedback notes', 'try again tomorrow'],
  ])('says when ReviewSail itself is at a limit, without blaming one host: %s', (limit, words, effect) => {
    const email = composeOperatorNotice({ ...about, kind: 'limit_reached', limit })!;
    expect(email.subject).toBe('ReviewSail has reached one of its own limits');
    expect(email.text).toContain(words);
    expect(email.text).toContain(effect);
    expect(email.text).toContain('ask Claude to raise the overall limit');
    expect(email.text).not.toContain('host@example.invalid');
  });
  it('shows what a host typed as text, never as part of the page', () => {
    const email = composeOperatorNotice({ ...senderName, property: '<img src=x> & Co' })!;
    expect(email.html).toContain('&lt;img src=x&gt; &amp; Co');
    expect(email.html).not.toContain('<img');
  });
  it('has nothing to say about a notice it does not know', () => {
    expect(composeOperatorNotice({ ...about, kind: 'other' })).toBeNull();
    expect(composeOperatorNotice({ ...about, kind: 'limit_reached', limit: 'other' })).toBeNull();
    expect(composeOperatorNotice({ ...about, kind: 'sender_name' })).toBeNull();
  });
});

describe('sending it', () => {
  it('does nothing when there is nothing to tell', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null });
    expect(await sendOperatorNotice(config, rpc, send)).toBe('nothing_to_send');
    expect(send).not.toHaveBeenCalled();
  });
  it('sends one email and records it', async () => {
    expect(await sendOperatorNotice(config, rpc, send)).toBe('sent');
    const [, init] = send.mock.calls[0];
    expect(init.headers['Idempotency-Key']).toBe('operator-notice/key-a');
    expect(JSON.parse(init.body)).toMatchObject({ from: 'alerts@example.invalid', to: ['operator@example.invalid'], subject: 'Sender name to approve: Sea Inn 2' });
    expect(rpc).toHaveBeenLastCalledWith('finish_operator_notice_v1', { p_token: 'token-a', p_sent: true });
  });
  it.each([
    ['refused', () => send.mockResolvedValueOnce(new Response('{}', { status: 422 }))],
    ['timed out', () => send.mockRejectedValueOnce(new Error('timeout'))],
    ['answered without an id', () => send.mockResolvedValueOnce(new Response('{}', { status: 200 }))],
  ])('records an email that was %s as not sent', async (_, arrange) => {
    arrange();
    expect(await sendOperatorNotice(config, rpc, send)).toBe('not_sent');
    expect(rpc).toHaveBeenLastCalledWith('finish_operator_notice_v1', { p_token: 'token-a', p_sent: false });
  });
  it('claims nothing without the email settings', async () => {
    expect(await sendOperatorNotice({ from: 'a@example.invalid' }, rpc, send)).toBe('not_configured');
    expect(await sendOperatorNotice({ resendKey: 'k' }, rpc, send)).toBe('not_configured');
    expect(rpc).not.toHaveBeenCalled();
  });
  it('sends nothing for an unreadable claim, and gives it back', async () => {
    for (const bad of [{ ...claim, email: 'nobody' }, { ...claim, kind: 'other' }]) {
      rpc.mockResolvedValueOnce({ data: bad, error: null });
      expect(await sendOperatorNotice(config, rpc, send)).toBe('invalid_claim');
      expect(rpc).toHaveBeenLastCalledWith('finish_operator_notice_v1', { p_token: 'token-a', p_sent: false });
    }
    rpc.mockResolvedValueOnce({ data: {}, error: null });
    expect(await sendOperatorNotice(config, rpc, send)).toBe('invalid_claim');
    expect(send).not.toHaveBeenCalled();
  });
  it('reports a database error without sending', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    expect(await sendOperatorNotice(config, rpc, send)).toBe('claim_failed');
    expect(send).not.toHaveBeenCalled();
  });
});
