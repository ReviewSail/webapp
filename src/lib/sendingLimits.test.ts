// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { limitNotice, readSendingLimits } from './sendingLimits';

const paid = { emailsToday: 5, emailsPerDay: 100, textsToday: 3, textsPerDay: 20, textsThisMonth: 40, textsPerMonth: 150 };
const trial = { emailsToday: 5, emailsPerDay: 30, textsToday: 0, textsPerDay: 0, textsThisMonth: 0, textsPerMonth: 0 };

describe('the notice a host gets at a limit', () => {
  it('is nothing with room left, or where texts are not part of the plan', () => {
    expect(limitNotice(paid)).toBeNull();
    expect(limitNotice(trial)).toBeNull();
    expect(limitNotice(null)).toBeNull();
  });
  it('says emails wait, and that a check-in may be missed', () => {
    expect(limitNotice({ ...trial, emailsToday: 30 })).toMatchObject({
      title: 'You’ve reached your email limit', description: expect.stringMatching(/30 emails in 24 hours.*wait.*check-in/),
    });
  });
  it('says who still gets a message when texts run out', () => {
    expect(limitNotice({ ...paid, textsToday: 20 })).toMatchObject({
      title: 'You’ve reached your text limit', description: expect.stringMatching(/20 texts in 24 hours. Until there’s room again, guests get an email instead, if emails are on.*only a phone number/),
    });
    expect(limitNotice({ ...paid, textsThisMonth: 150 })?.description).toMatch(/150 texts in 30 days/);
  });
  it('puts emails first: then nothing goes at all', () => {
    expect(limitNotice({ ...paid, emailsToday: 100, textsToday: 20 })?.title).toMatch(/email/);
  });
});

describe('reading the database’s answer', () => {
  it('takes six numbers and nothing less', () => {
    expect(readSendingLimits(paid)).toEqual(paid);
    for (const bad of [null, undefined, {}, { ...paid, textsToday: '3' }, 'x']) expect(readSendingLimits(bad)).toBeNull();
  });
});
