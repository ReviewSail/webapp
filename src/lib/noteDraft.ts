/**
 * A phone can reload this page while the guest is away in Google Maps. The
 * half-written note is kept in that tab only, and goes when the tab is closed.
 */
export type NoteDraft = {
  star: number | null; text: string; name: string; email: string;
  good: string[]; better: string[];
};

const EMPTY: NoteDraft = { star: null, text: '', name: '', email: '', good: [], better: [] };

export function readDraft(key: string): NoteDraft {
  try {
    return { ...EMPTY, ...JSON.parse(sessionStorage.getItem(key) ?? '{}') };
  } catch {
    return EMPTY;
  }
}

export function writeDraft(key: string, draft: NoteDraft | null) {
  try {
    if (draft && (draft.star !== null || draft.text || draft.name || draft.email || draft.good.length || draft.better.length)) {
      sessionStorage.setItem(key, JSON.stringify(draft));
    } else sessionStorage.removeItem(key);
  } catch { /* Storage can be switched off; the page still works without it. */ }
}
