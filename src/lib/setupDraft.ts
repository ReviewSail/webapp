import type { Location } from '../context/ReviewSailContext';

/**
 * What a host has typed in setup but not saved yet. "Finish later" and a page
 * reload both take the form away, so it is kept in this tab only, per
 * property, and goes when setup is finished or the tab is closed.
 */
const draftKey = (id: string) => `reviewsail:setup-draft:v1:${id}`;

/**
 * The saved values the draft was typed over. If they have changed since, in
 * Settings or on another device, the draft is out of date and is ignored.
 */
export const savedSetup = (location: Location): string => JSON.stringify([
  location.name, location.timezone, location.recoveryEmail, location.bookingSites, location.googlePlaceUrl,
  location.checkinSchedule, location.midstayEnabled, location.usualArrival, location.channelManager,
].map(value => value ?? null));

export function readSetupDraft<T extends object>(location: Location): Partial<T> {
  try {
    const kept = JSON.parse(sessionStorage.getItem(draftKey(location.id)) ?? 'null');
    return kept?.saved === savedSetup(location) && kept.values ? kept.values : {};
  } catch { return {}; }
}

export function writeSetupDraft(id: string, saved: string, values: object): void {
  try { sessionStorage.setItem(draftKey(id), JSON.stringify({ saved, values })); } catch { /* Setup still works without it. */ }
}

export function clearSetupDraft(id: string): void {
  try { sessionStorage.removeItem(draftKey(id)); } catch { /* Nothing was kept. */ }
}
