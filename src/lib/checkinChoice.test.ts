import { describe, expect, it } from 'vitest';
import { checkinAnswered, checkinChanges, checkinOptions, initialCheckin } from './checkinChoice';

const fresh = { checkinSchedule: 'both' as const, midstayEnabled: true };

describe('the check-in question in setup', () => {
  it('suggests one message to a host who hasn’t answered, though sign-up gives a property both', () => {
    expect(checkinAnswered(fresh, false)).toBe(false);
    expect(initialCheckin(fresh, false)).toBe('arrival');
    expect(checkinOptions(fresh, false)).toEqual(['arrival', 'day2', 'none']);
  });
  it('keeps every answer a host has saved', () => {
    expect(initialCheckin({ checkinSchedule: 'day2', midstayEnabled: true }, false)).toBe('day2');
    expect(initialCheckin({ checkinSchedule: 'both', midstayEnabled: false }, false)).toBe('none');
    expect(checkinAnswered({ checkinSchedule: 'both', midstayEnabled: false }, false)).toBe(true);
    // Past this step already: "both" was picked in Settings, not left by sign-up.
    expect(initialCheckin(fresh, true)).toBe('both');
    expect(checkinOptions(fresh, true)).toContain('both');
    expect(initialCheckin({ checkinSchedule: null, midstayEnabled: true }, false)).toBe('legacy');
    expect(checkinOptions({ checkinSchedule: null, midstayEnabled: false }, false)).toContain('legacy');
  });
  it('saves only what differs from the property', () => {
    expect(checkinChanges(fresh, 'arrival')).toEqual({ checkinSchedule: 'arrival', midstayEnabled: true });
    expect(checkinChanges({ checkinSchedule: 'day2', midstayEnabled: true }, 'day2')).toBeNull();
    // Turning them off keeps the schedule, for when they come back on.
    expect(checkinChanges({ checkinSchedule: 'day2', midstayEnabled: true }, 'none')).toEqual({ midstayEnabled: false });
    expect(checkinChanges({ checkinSchedule: null, midstayEnabled: false }, 'legacy')).toEqual({ checkinSchedule: null, midstayEnabled: true });
  });
});
