// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { CONTACT_DETAILS, ORDINARY_WORDS } from './contentRuleCases';
import { propertyNameProblem, saveProblem, wordingProblem } from './hostWording';

describe('a property name', () => {
  it('is fine as hosts write them', () => {
    for (const name of ['Gransäng Loft House', 'St. Anna Hotel & Spa', 'Villa 22', 'a'.repeat(80)]) expect(propertyNameProblem(name)).toBeNull();
  });
  it('says what to do about a full stop with no space after it', () => {
    expect(propertyNameProblem('St.Anna')).toMatch(/space after it/);
    expect(propertyNameProblem('St. Anna')).toBeNull();
    expect(wordingProblem({ text: 'Hej {firstName}.Tack för besöket! {reviewLink}', channel: 'email' })).toMatch(/space after it/);
  });
  it('can’t hold a way to reach anyone, or run on', () => {
    expect(propertyNameProblem('evil.example')).toMatch(/web addresses, email addresses and phone numbers/);
    expect(propertyNameProblem('a'.repeat(81))).toMatch(/80 characters/);
  });
});

describe('a message’s wording', () => {
  it('is refused exactly when the database refuses it', () => {
    for (const text of CONTACT_DETAILS) expect(wordingProblem({ text, channel: 'email' })).toMatch(/Take out/);
    for (const text of ORDINARY_WORDS) expect(wordingProblem({ text, channel: 'email' })).toBeNull();
  });
  it('is kept to two texts, counted as sent', () => {
    expect(wordingProblem({ text: 'Tack!', channel: 'text', asSent: 'a'.repeat(306) })).toBeNull();
    expect(wordingProblem({ text: 'Tack!', channel: 'text', asSent: 'a'.repeat(307) })).toMatch(/3 texts.*2 at most/);
    expect(wordingProblem({ text: 'Tack! 😀', channel: 'text', asSent: `${'a'.repeat(140)}😀` })).toMatch(/“😀”/);
    expect(wordingProblem({ text: 'a'.repeat(321), channel: 'text' })).toMatch(/320 characters/);
  });
  it('has room for a longer email', () => {
    expect(wordingProblem({ text: 'a'.repeat(2000), channel: 'email' })).toBeNull();
    expect(wordingProblem({ text: 'a'.repeat(2001), channel: 'email' })).toMatch(/2,000 characters/);
  });
});

describe('a save the database refuses', () => {
  const refused = (constraint: string) => saveProblem({ message: `new row for relation "x" violates check constraint "${constraint}"` });
  it('is explained in the same words', () => {
    expect(refused('locations_name_no_contact_details')).toMatch(/property name/);
    expect(refused('locations_name_length')).toMatch(/80 characters/);
    expect(refused('locations_google_link')).toMatch(/Google review link/);
    expect(refused('message_templates_no_contact_details')).toMatch(/Take out/);
    expect(refused('message_templates_length')).toMatch(/too long/);
  });
  it('is passed on as it is when it is about something else', () => {
    expect(saveProblem({ message: 'Failed to fetch' })).toBe('Failed to fetch');
    expect(saveProblem(null)).toMatch(/Couldn’t save/);
  });
});
