// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { isOwnTestSend } from '../../supabase/functions/process-reviews/testSend';

const test = { source: 'reviewsail_test' };
describe('a test email the owner sends to themselves', () => {
  it('is one when a test stay goes to the signed-in person’s own email', () => {
    expect(isOwnTestSend(test, { email: 'Owner@Example.com ' }, 'owner@example.com')).toBe(true);
  });
  it('is not one for a real guest, another address, or an unknown caller', () => {
    expect(isOwnTestSend({ source: 'csv' }, { email: 'owner@example.com' }, 'owner@example.com')).toBe(false);
    expect(isOwnTestSend(test, { email: 'guest@example.com' }, 'owner@example.com')).toBe(false);
    expect(isOwnTestSend(test, { email: 'owner@example.com' }, null)).toBe(false);
    expect(isOwnTestSend(test, { email: '' }, '')).toBe(false);
    expect(isOwnTestSend(test, { email: null }, 'owner@example.com')).toBe(false);
  });
});
