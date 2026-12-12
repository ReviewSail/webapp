import { Bug, HelpCircle, Heart, Lightbulb, type LucideIcon } from 'lucide-react';

/**
 * Notes about ReviewSail itself, from the "Feedback on the app" button. Not
 * guest feedback (that is `guest_feedback` and the Guest feedback page).
 *
 * Keep the values in step with KIND_LABELS in
 * supabase/functions/send-app-feedback/handler.ts and the check on the
 * app_feedback table.
 */
export type FeedbackKind = 'broken' | 'confusing' | 'idea' | 'love';

export const FEEDBACK_KINDS: ReadonlyArray<{ value: FeedbackKind; label: string; icon: LucideIcon; prompt: string }> = [
  { value: 'broken', label: 'Broken', icon: Bug, prompt: 'What went wrong?' },
  { value: 'confusing', label: 'Confusing', icon: HelpCircle, prompt: 'What was confusing?' },
  { value: 'idea', label: 'Idea', icon: Lightbulb, prompt: 'What would make it better?' },
  { value: 'love', label: 'Love it', icon: Heart, prompt: 'What worked well?' },
];

export const kindLabel = (kind: string) => FEEDBACK_KINDS.find(item => item.value === kind)?.label ?? kind;

/** Only problems get the "what did you expect" box: that is what makes a bug fixable. */
export const asksWhatExpected = (kind: FeedbackKind | null) => kind === 'broken' || kind === 'confusing';

export const MAX_FEEDBACK_LENGTH = 4000;

export const canSendFeedback = (kind: FeedbackKind | null, message: string) => !!kind && message.trim().length > 0;

/**
 * A short, readable device line for the note, e.g. "iPhone · Safari · 390×844".
 * Good enough to reproduce a layout problem; the full user agent is noise.
 */
export function describeDevice(userAgent: string, width: number, height: number): string {
  const ua = userAgent;
  const device = /iPad/.test(ua) ? 'iPad'
    : /iPhone/.test(ua) ? 'iPhone'
    : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet')
    : /Macintosh|Mac OS X/.test(ua) ? 'Mac'
    : /Windows/.test(ua) ? 'Windows'
    : /Linux/.test(ua) ? 'Linux'
    : 'Unknown device';
  const browser = /Edg\//.test(ua) ? 'Edge'
    : /CriOS|Chrome\//.test(ua) ? 'Chrome'
    : /FxiOS|Firefox\//.test(ua) ? 'Firefox'
    : /Safari\//.test(ua) ? 'Safari'
    : 'Other browser';
  return `${device} · ${browser} · ${width}×${height}`;
}

const PAGE_NAMES: Record<string, string> = {
  '/dashboard': 'Overview',
  '/inbox': 'Guest feedback',
  '/reply': 'Review replies',
  '/guests': 'Guests',
  '/import': 'Import guests',
  '/analytics': 'Analytics',
  '/settings': 'Settings',
  '/app-feedback': 'App feedback',
};

/** The screen's name as the sidebar shows it, so the form can say what it is attaching. */
export const pageName = (pathname: string) => PAGE_NAMES[pathname.replace(/\/+$/, '') || '/'] ?? pathname;

export type AppFeedbackPayload = {
  kind: FeedbackKind;
  message: string;
  expected?: string;
  page: string;
  device: string;
  version: string;
  locationId?: string;
};

export function buildFeedbackPayload(input: {
  kind: FeedbackKind;
  message: string;
  expected: string;
  page: string;
  device: string;
  version: string;
  locationId: string | null;
}): AppFeedbackPayload {
  const expected = asksWhatExpected(input.kind) ? input.expected.trim() : '';
  return {
    kind: input.kind,
    message: input.message.trim(),
    ...(expected ? { expected } : {}),
    page: input.page,
    device: input.device,
    version: input.version,
    ...(input.locationId ? { locationId: input.locationId } : {}),
  };
}

/** One saved note, as the App feedback page reads it. */
export type AppFeedbackNote = {
  id: string;
  kind: FeedbackKind;
  message: string;
  expected: string | null;
  user_email: string | null;
  property_name: string | null;
  page: string | null;
  device: string | null;
  app_version: string | null;
  created_at: string;
};

export const APP_FEEDBACK_COLUMNS = 'id, kind, message, expected, user_email, property_name, page, device, app_version, created_at';

export const appFeedbackKey = (userId?: string) => ['app_feedback', userId] as const;
