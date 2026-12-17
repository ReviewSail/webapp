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
  /** A data URL from shrinkPhoto. */
  photo?: string;
};

export function buildFeedbackPayload(input: {
  kind: FeedbackKind;
  message: string;
  expected: string;
  page: string;
  device: string;
  version: string;
  locationId: string | null;
  photo?: string | null;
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
    ...(input.photo ? { photo: input.photo } : {}),
  };
}

/** Longest side of a sent photo. Plenty to read a screenshot; a phone photo shrinks from ~4 MB to ~300 kB. */
export const PHOTO_MAX_SIDE = 1600;

/**
 * Turns a picked photo or screenshot into a small JPEG data URL, so a
 * phone on a weak connection isn't uploading megabytes. Throws when the
 * browser can't read the file as an image.
 */
export async function shrinkPhoto(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('not an image');
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('no canvas');
  // JPEG keeps nothing see-through, and an empty canvas would turn it black:
  // a Mac window screenshot's shadow would arrive as a thick black frame.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.82);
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
  photo_path: string | null;
  created_at: string;
};

export const APP_FEEDBACK_COLUMNS = 'id, kind, message, expected, user_email, property_name, page, device, app_version, photo_path, created_at';

/** Private bucket the send-app-feedback function saves photos to, under the account's id. */
export const APP_FEEDBACK_PHOTOS = 'app-feedback-photos';

export const appFeedbackKey = (userId?: string) => ['app_feedback', userId] as const;
