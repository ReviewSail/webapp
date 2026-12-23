import { useSyncExternalStore } from 'react';

/**
 * A new host's first setup gets the whole screen (see Layout). These rules
 * decide when, and remember a host's "Save and finish later" in this browser.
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

/** The open setup form's own save. "Save and finish later" is in the header, outside the form. */
let openForm: (() => Promise<void>) | null = null;

/** Called by the form while it is open; returns how to stop. */
export const onSaveSetup = (save: () => Promise<void>): (() => void) => {
  openForm = save;
  return () => { if (openForm === save) openForm = null; };
};

/** Saves what has been filled in so far. Rejects when that fails. */
export const saveSetupSoFar = async (): Promise<void> => { await openForm?.(); };

/**
 * The property whose "ready" screen is showing: from finishing setup until the
 * host moves on from it. Kept for the tab, since paying reloads the page.
 */
const READY_KEY = 'reviewsail:setup-ready:v1';
const listeners = new Set<() => void>();
const readyId = (): string | null => { try { return sessionStorage.getItem(READY_KEY); } catch { return null; } };
const setReady = (id: string | null) => {
  try { if (id) sessionStorage.setItem(READY_KEY, id); else sessionStorage.removeItem(READY_KEY); } catch { /* They land on the Overview instead. */ }
  listeners.forEach(listener => listener());
};
export const markSetupReady = (id: string): void => setReady(id);
export const clearSetupReady = (): void => setReady(null);
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useSetupReady = (id: string | null | undefined): boolean => {
  const ready = useSyncExternalStore(subscribe, readyId);
  return !!id && ready === id;
};

/** The property's name for headers: the placeholder reads as "New property". */
export const propertyLabel = (name: string): string => (name === PLACEHOLDER_NAME ? 'New property' : name);
