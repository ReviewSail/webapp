import { describe, expect, it } from 'vitest';
import { checkinPreview, guestTimeline, invitePreview } from './guestPreview';
import { composeCheckinEmail, composeInviteEmail, composeShareEmail, EMAIL_WORDING } from '../../supabase/functions/process-reviews/inviteEmail';

const links = { reviewUrl: 'https://x.invalid/r', unsubscribeUrl: 'https://x.invalid/u', googleUrl: 'https://g.page/r/x/review', alreadyReviewedUrl: 'https://x.invalid/a' };

describe('invitePreview', () => {
  it('shows the words the sender really emails', () => {
    const shown = invitePreview('', 'Harbour Inn');
    const sent = composeInviteEmail({ template: EMAIL_WORDING, firstName: 'Anna', lastName: '', locationName: 'Harbour Inn', ...links });
    expect(shown.subject).toBe(sent.subject);
    for (const line of [...shown.before, shown.button, ...shown.after]) expect(sent.text).toContain(line);
    expect(shown.before[0]).toContain('Hi Anna, thanks for staying at Harbour Inn!');
  });
  it('uses the host’s own wording, and names a link in the middle of a sentence', () => {
    const shown = invitePreview('Hej {firstName}! Use {reviewLink} to tell us.\n\nSee you, Eva', 'Harbour Inn');
    expect(shown.before.join(' ')).toContain('Hej Anna! Use this link to tell us.');
    expect([...shown.before, ...shown.after].join(' ')).not.toContain('{');
  });
});

describe('checkinPreview', () => {
  it('shows the words the sender really emails', () => {
    const shown = checkinPreview('', 'Harbour Inn', 'day2');
    const sent = composeCheckinEmail({ firstName: 'Anna', locationName: 'Harbour Inn', question: 'How was your first night?', helpUrl: 'https://x.invalid/h' });
    expect(shown.subject).toBe(sent.subject);
    expect(shown.question).toBe('How was your first night?');
    for (const line of [...shown.before, shown.question!, ...shown.offer]) expect(sent.text).toContain(line);
    expect(sent.text).toContain(shown.button);
  });
  it('asks what fits the moment', () => {
    expect(checkinPreview('', 'Harbour Inn', 'arrival').question).toBe('How are you settling in?');
    expect(checkinPreview('', 'Harbour Inn', 'both').question).toBe('How are you settling in?');
    expect(checkinPreview('', 'Harbour Inn', 'legacy').question).toBe('How is your stay going?');
  });
  it('shows the host’s own wording instead', () => {
    const shown = checkinPreview('Hej {firstName}! Välkommen till {locationName}.', 'Harbour Inn', 'arrival');
    expect(shown.before).toEqual(['Hej Anna! Välkommen till Harbour Inn.']);
    expect(shown.question).toBeNull();
    expect(shown.offer).toEqual([]);
  });
});

describe('guestTimeline', () => {
  const plan = (checkin: Parameters<typeof guestTimeline>[0]['checkin'], google = false, arrival = '16:00') =>
    guestTimeline({ checkin, google, arrival, timezone: 'Europe/Stockholm' }).map(item => `${item.when}: ${item.what}`);
  it('lists what each guest gets, in order', () => {
    expect(plan('arrival')).toEqual(['Arrival day: How’s your stay?', 'Checkout day: How was your stay?', '3 days later: Reminder: how was your stay?']);
    expect(plan('day2', true)).toEqual(['Day after arrival: How’s your stay?', 'Checkout day: How was your stay?', 'Next morning: Help the next guest']);
    expect(plan('none')).toEqual(['Checkout day: How was your stay?', '3 days later: Reminder: how was your stay?']);
    expect(plan('both')).toHaveLength(4);
    expect(plan('legacy')[0]).toBe('During the stay: How’s your stay?');
  });
  it('says the morning when a late arrival pushes the check-in there, once', () => {
    expect(plan('arrival', false, '19:00')[0]).toBe('Morning after arrival: How’s your stay?');
    expect(plan('both', false, '19:00')).toHaveLength(3);
  });
  it('names the Google email as the sender does', () => {
    const share = composeShareEmail({ firstName: 'Anna', locationName: 'Harbour Inn', ...links });
    expect(guestTimeline({ checkin: 'none', google: true, arrival: '16:00', timezone: 'UTC' }).at(-1)!.what).toBe(share.subject);
  });
});
