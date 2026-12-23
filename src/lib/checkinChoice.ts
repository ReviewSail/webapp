import type { Location } from '../context/ReviewSailContext';

/** The check-in question as setup asks it: one of the schedules, or none. */
export type CheckinChoice = 'arrival' | 'day2' | 'both' | 'legacy' | 'none';
type Saved = Pick<Location, 'checkinSchedule' | 'midstayEnabled'>;

/**
 * Whether the saved check-ins are the host's own answer. Sign-up gives every
 * property "both", switched on, which setup's question never saves itself, so
 * anything else is an answer. `pastStep` is a host who has been through the
 * question on this device: a "both" they have now was picked in Settings.
 */
export const checkinAnswered = (saved: Saved, pastStep: boolean): boolean =>
  pastStep || saved.checkinSchedule !== 'both' || saved.midstayEnabled === false;

/** What to show chosen: the saved answer, or one message on arrival day as the suggestion. */
export function initialCheckin(saved: Saved, pastStep: boolean): CheckinChoice {
  if (saved.midstayEnabled === false) return 'none';
  if (!checkinAnswered(saved, pastStep)) return 'arrival';
  return saved.checkinSchedule ?? 'legacy';
}

/** The three choices, plus the one the property already has when it is another. */
export function checkinOptions(saved: Saved, pastStep: boolean): CheckinChoice[] {
  const kept: CheckinChoice[] = !saved.checkinSchedule ? ['legacy']
    : saved.checkinSchedule === 'both' && pastStep ? ['both'] : [];
  return ['arrival', 'day2', ...kept, 'none'];
}

/** What saving the choice changes on the property, or null when it already is so. */
export function checkinChanges(saved: Saved, choice: CheckinChoice): Partial<Saved> | null {
  const on = saved.midstayEnabled !== false;
  if (choice === 'none') return on ? { midstayEnabled: false } : null;
  const checkinSchedule = choice === 'legacy' ? null : choice;
  return on && checkinSchedule === (saved.checkinSchedule ?? null) ? null : { checkinSchedule, midstayEnabled: true };
}
