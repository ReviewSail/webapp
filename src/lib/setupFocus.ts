/**
 * A new host's first setup gets the whole screen (see Layout). These rules
 * decide when, and remember a host's "Finish later" in this browser.
 */

/** Every property starts with this name until the host gives it one. */
const PLACEHOLDER_NAME = 'Main Location';

/** True while no property in the account has finished setup: a first-time account. */
export const isFirstSetup = (locations: { onboardingComplete: boolean }[]): boolean =>
  locations.length > 0 && locations.every(location => !location.onboardingComplete);

const laterKey = (id: string) => `reviewsail:setup-later:v1:${id}`;

export const setupDeferred = (id: string): boolean => {
  try { return localStorage.getItem(laterKey(id)) === '1'; } catch { return false; }
};

export const deferSetup = (id: string): void => {
  try { localStorage.setItem(laterKey(id), '1'); } catch { /* The app still works; setup shows again next time. */ }
};

/** The property's name for headers: the placeholder reads as "New property". */
export const propertyLabel = (name: string): string => (name === PLACEHOLDER_NAME ? 'New property' : name);
