// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { composeOwnerAlert } from '../../supabase/functions/owner-feedback-alerts/alertEmail';

const inbox = 'https://app.example/inbox';
const compose = (details: Partial<Parameters<typeof composeOwnerAlert>[0]> = {}) =>
  composeOwnerAlert({ property: 'Sea View House', inboxUrl: inbox, ...details });

describe('the email a host gets about private feedback', () => {
  it.each([[1, '1-star rating from a guest', '★☆☆☆☆'], [2, '2-star rating from a guest', '★★☆☆☆'], [3, '3-star rating from a guest', '★★★☆☆']])(
    'leads with the rating after %i stars', (rating, subject, stars) => {
      const mail = compose({ kind: 'complaint', rating });
      expect(mail.subject).toBe(subject);
      expect(mail.html.replace(/<[^>]+>/g, '')).toContain(stars);
      expect(mail.html).toContain(`aria-label="${rating} out of 5 stars"`);
      expect(mail.text).toContain(`${rating} out of 5 stars`);
    });

  it('has a flat blue button like the app’s own', () => {
    const button = /<a href[^>]*style="([^"]*)"/.exec(compose({ kind: 'complaint', rating: 1 }).html)![1];
    expect(button).toContain('background-color:#0071c2');
    expect(button).not.toMatch(/gradient|text-shadow/);
  });

  it('says whether the guest can be written back to', () => {
    expect(compose({ kind: 'complaint', rating: 2, canReply: true }).text).toContain('Their email address is with the note.');
    expect(compose({ kind: 'complaint', rating: 2, canReply: false }).text)
      .toContain('No email address was left. Reply through your booking site.');
  });

  it('puts a request for a reply in the subject', () => {
    const mail = compose({ kind: 'recovery', canReply: true });
    expect(mail.subject).toBe('A guest wants a reply');
    expect(mail.html).not.toContain('★');
  });

  it('does not claim a reply is wanted when no address was left', () => {
    expect(compose({ kind: 'recovery', canReply: false }).subject).toBe('A guest added to their note');
  });

  it('treats a problem during a stay as urgent and opens that report', () => {
    const mail = compose({ issueId: 'a b', kind: 'complaint', rating: 1 });
    expect(mail.subject).toBe('A guest needs help');
    expect(mail.html).toContain(`href="${inbox}?issue=a%20b"`);
    expect(mail.html).toContain('>Open the report</a>');
    expect(mail.text).toContain(`${inbox}?issue=a%20b`);
  });

  // The database may be older than the function for a short while during a release.
  it('still makes sense with no details at all', () => {
    const mail = compose();
    expect(mail.subject).toBe('New guest feedback');
    expect(mail.text).toContain('Sea View House');
    expect(mail.text).toContain(inbox);
    expect(mail.text).not.toContain('email address');
    expect(mail.html).toContain('>Read the note</a>');
  });

  it('always links to the inbox and says the guest was sent nothing', () => {
    const mail = compose({ kind: 'complaint', rating: 2 });
    expect(mail.html).toContain(`href="${inbox}"`);
    expect(mail.text).toContain('The guest has not been sent a reply.');
    expect(mail.text).toContain('Turn alerts off in your ReviewSail inbox.');
  });

  it('shows a property name safely', () => {
    const mail = compose({ property: '<img src=x> & "Co"' });
    expect(mail.html).not.toContain('<img');
    expect(mail.html).toContain('&lt;img src=x&gt; &amp; &quot;Co&quot;');
  });
});
