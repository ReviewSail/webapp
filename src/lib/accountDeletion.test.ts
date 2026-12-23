import { describe, expect, it, vi } from 'vitest';
import { confirmationMatches, confirmationWord, deletionDay, planBlocksDeletion, readDeletionRefusal } from './accountDeletion';
import { confirmationWord as serverWord } from '../../supabase/functions/delete-account/handler';

vi.mock('../integrations/supabase/client', () => ({ supabase: {} }));

describe('account deletion helpers', () => {
  it('asks for the chosen business name, or DELETE, the same way the function does', () => {
    for (const name of ['Gransäng Loft', '  Lakeside   Cabins ', 'My Account', '', null]) {
      expect(confirmationMatches(confirmationWord(name), serverWord(name))).toBe(true);
    }
    expect(confirmationWord('My Account')).toBe('DELETE');
    expect(confirmationWord(null)).toBe('DELETE');
  });

  it('matches exactly, apart from spacing and how an accent was typed', () => {
    expect(confirmationMatches('  Gransäng  Loft ', 'Gransäng Loft')).toBe(true);
    expect(confirmationMatches('gransäng loft', 'Gransäng Loft')).toBe(false);
    expect(confirmationMatches('DELETE', 'DELETE')).toBe(true);
    expect(confirmationMatches('delete', 'DELETE')).toBe(false);
  });

  it('waits while a plan bills, or could', () => {
    for (const status of ['active', 'trialing', 'past_due', 'unpaid', 'incomplete']) expect(planBlocksDeletion(status)).toBe(true);
    for (const status of ['canceled', 'inactive', null, undefined]) expect(planBlocksDeletion(status)).toBe(false);
    // The free trial that setup starts has nothing at Stripe, so it bills nothing.
    expect(planBlocksDeletion('trialing', false)).toBe(false);
    expect(planBlocksDeletion('active', false)).toBe(true);
  });

  it('names the day plainly', () => {
    expect(deletionDay('2026-12-26T09:00:00Z')).toBe('Saturday 26 December');
  });

  it('reads the function’s refusal, or falls back to a safe sentence', async () => {
    expect(await readDeletionRefusal({ context: { json: async () => ({ code: 'plan_active', error: 'Cancel your plan in Billing first.' }) } }))
      .toEqual({ code: 'plan_active', message: 'Cancel your plan in Billing first.' });
    expect((await readDeletionRefusal({ context: { json: async () => { throw new Error('used'); } } })).message)
      .toBe('We couldn’t schedule the deletion. Nothing was deleted. Try again.');
  });
});
