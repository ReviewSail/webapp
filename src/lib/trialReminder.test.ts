// @vitest-environment node
import { existsSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { composeTrialReminder, sendTrialReminder } from '../../supabase/functions/owner-feedback-alerts/trialReminder';
import { inviteSubject } from '../../supabase/functions/process-reviews/inviteEmail';
import { PLAN_PRICE_MONTHLY } from './plan';

const config = { resendKey: 'test-key', from: 'alerts@example.invalid', appUrl: 'https://app.example.invalid', supabaseUrl: 'https://db.example.invalid' };
const billing = 'https://app.example.invalid/settings?tab=billing';
const claim = { token: 'token-a', key: 'key-a', email: 'host@example.invalid', endsOn: '2027-01-06', property: 'Sea Inn' };
const rpc = vi.fn();
const send = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockImplementation(async (name: string) => ({ data: name === 'claim_trial_reminder_v1' ? claim : true, error: null }));
  send.mockResolvedValue(new Response(JSON.stringify({ id: 'provider-1' }), { status: 200 }));
});

const origin = 'https://app.example.invalid';
const read = (html: string) => html.replace(/<head>.*<\/head>/s, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');

describe('what the reminder says', () => {
  it('says when the trial ends, what it costs, and what happens without a card', () => {
    const email = composeTrialReminder({ endsOn: '2027-01-06', property: 'Sea Inn', appUrl: origin })!;
    expect(email.subject).toBe('Your free trial ends on Wednesday 6 January');
    for (const body of [email.text, read(email.html)]) {
      expect(body).toContain('Your free trial ends on Wednesday 6 January');
      expect(body).toContain('Add a card and your guests at Sea Inn keep getting their messages.');
      expect(body).toContain(`${PLAN_PRICE_MONTHLY} after the trial, for all your properties. Cancel anytime.`);
      expect(body).toContain('Without a card, messages to guests stop on 6 January. Your account and bookings stay.');
    }
    expect(email.text).toContain(billing);
    expect(email.html).toContain(`href="${billing}"`);
  });
  it('keeps the date on one line in the headline', () => {
    expect(composeTrialReminder({ endsOn: '2027-01-06', appUrl: origin })!.html).toContain('Wednesday&nbsp;6&nbsp;January');
  });
  const pictures = (html: string) => ({
    behind: [...html.matchAll(/background-image:url\('([^']+)'\)/g)].map(([, src]) => src),
    inline: html.match(/<img [^>]+>/g)!,
  });
  const ours = (src: string) => existsSync(new URL(`../../public${src.replace(origin, '')}`, import.meta.url));
  it('says everything without its pictures, which have our name or nothing in their place', () => {
    const { html } = composeTrialReminder({ endsOn: '2027-01-06', appUrl: origin })!;
    const { behind, inline } = pictures(html);
    expect(inline.map(tag => tag.match(/alt="([^"]*)"/)![1])).toEqual(['ReviewSail', '']);
    expect(behind).toEqual([`${origin}/email/lake-house.jpg`]);
    for (const src of [...behind, ...inline.map(tag => tag.match(/src="([^"]+)"/)![1])]) expect(ours(src)).toBe(true);
  });
  it('shows the property’s own picture when it has one', () => {
    const { html } = composeTrialReminder({ endsOn: '2027-01-06', appUrl: origin, photoUrl: "https://db.example.invalid/a'b.jpg?x=1&y=2" })!;
    expect(pictures(html).behind).toEqual(['https://db.example.invalid/a%27b.jpg?x=1&amp;y=2']);
  });
  it('shows the message guests really get after checkout, from the property', () => {
    expect(read(composeTrialReminder({ endsOn: '2027-01-06', property: 'Sea Inn', appUrl: origin })!.html)).toContain(`Sea Inn Checkout day ${inviteSubject()}`);
    expect(read(composeTrialReminder({ endsOn: '2027-01-06', appUrl: origin })!.html)).toContain(`Your property Checkout day ${inviteSubject()}`);
  });
  it('leaves the property out when there are several', () => {
    const email = composeTrialReminder({ endsOn: '2027-01-06', appUrl: origin })!;
    for (const body of [email.text, read(email.html)]) {
      expect(body).toContain('Add a card and your guests keep getting their messages.');
      expect(body).not.toMatch(/undefined|null/);
    }
  });
  it('shows what a host typed as text, never as part of the page', () => {
    const email = composeTrialReminder({ endsOn: '2027-01-06', property: '<b>x</b> & "Co"', appUrl: origin })!;
    expect(email.html).toContain('&lt;b&gt;x&lt;/b&gt; &amp; &quot;Co&quot;');
    expect(email.html).not.toContain('<b>');
  });
  it.each(['', 'soon', '2027-13-45', undefined])('says nothing without a real date: %s', endsOn => {
    expect(composeTrialReminder({ endsOn, appUrl: origin })).toBeNull();
  });
});

describe('sending it', () => {
  it('does nothing when nobody is due', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null });
    expect(await sendTrialReminder(config, rpc, send)).toBe('nothing_to_send');
    expect(send).not.toHaveBeenCalled();
  });
  it('sends one email and records it', async () => {
    expect(await sendTrialReminder(config, rpc, send)).toBe('sent');
    const [url, init] = send.mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.headers['Idempotency-Key']).toBe('trial-reminder/key-a');
    expect(JSON.parse(init.body)).toMatchObject({ from: 'ReviewSail <alerts@example.invalid>', to: ['host@example.invalid'], subject: 'Your free trial ends on Wednesday 6 January' });
    expect(rpc).toHaveBeenLastCalledWith('finish_trial_reminder_v1', { p_token: 'token-a', p_sent: true });
  });
  it('keeps a sender name that is already set', async () => {
    await sendTrialReminder({ ...config, from: 'Sail <a@example.invalid>' }, rpc, send);
    expect(JSON.parse(send.mock.calls[0][1].body).from).toBe('Sail <a@example.invalid>');
  });
  it('sends the picture the host saved for the property', async () => {
    const photo = '00000000-0000-4000-8000-0000000000c1/abc-1.jpg';
    rpc.mockResolvedValueOnce({ data: { ...claim, photo }, error: null });
    await sendTrialReminder(config, rpc, send);
    expect(JSON.parse(send.mock.calls[0][1].body).html).toContain(`url('https://db.example.invalid/storage/v1/object/public/property-photos/${photo}')`);
  });
  it.each([
    ['there is none', {}, {}],
    ['its path is not one of ours', { photo: '../secret.jpg' }, {}],
    ['the storage address is missing', { photo: '00000000-0000-4000-8000-0000000000c1/abc-1.jpg' }, { supabaseUrl: undefined }],
  ])('sends the cottage when %s', async (_, extra, settings) => {
    rpc.mockResolvedValueOnce({ data: { ...claim, ...extra }, error: null });
    expect(await sendTrialReminder({ ...config, ...settings }, rpc, send)).toBe('sent');
    const { html } = JSON.parse(send.mock.calls[0][1].body);
    expect(html).toContain('/email/lake-house.jpg');
    expect(html).not.toContain('property-photos');
  });
  it.each([
    ['refused', () => send.mockResolvedValueOnce(new Response('{}', { status: 422 }))],
    ['timed out', () => send.mockRejectedValueOnce(new Error('timeout'))],
    ['answered without an id', () => send.mockResolvedValueOnce(new Response('{}', { status: 200 }))],
  ])('records an email that was %s as not sent', async (_, arrange) => {
    arrange();
    expect(await sendTrialReminder(config, rpc, send)).toBe('not_sent');
    expect(rpc).toHaveBeenLastCalledWith('finish_trial_reminder_v1', { p_token: 'token-a', p_sent: false });
  });
  it('claims nothing without the email settings or a safe app address', async () => {
    for (const missing of [{ resendKey: undefined }, { from: undefined }, { appUrl: undefined }, { appUrl: 'http://app.example.invalid' }, { appUrl: 'https://app.example.invalid/x' }]) {
      expect(await sendTrialReminder({ ...config, ...missing }, rpc, send)).toBe('not_configured');
    }
    expect(rpc).not.toHaveBeenCalled();
  });
  it('sends nothing for an unreadable claim, and gives it back', async () => {
    for (const bad of [{ ...claim, email: 'nobody' }, { ...claim, endsOn: 'soon' }, { ...claim, key: undefined }]) {
      rpc.mockResolvedValueOnce({ data: bad, error: null });
      expect(await sendTrialReminder(config, rpc, send)).toBe('invalid_claim');
      expect(rpc).toHaveBeenLastCalledWith('finish_trial_reminder_v1', { p_token: 'token-a', p_sent: false });
    }
    rpc.mockResolvedValueOnce({ data: {}, error: null });
    expect(await sendTrialReminder(config, rpc, send)).toBe('invalid_claim');
    expect(send).not.toHaveBeenCalled();
  });
  it('reports a database error without sending', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    expect(await sendTrialReminder(config, rpc, send)).toBe('claim_failed');
    expect(send).not.toHaveBeenCalled();
  });
});
