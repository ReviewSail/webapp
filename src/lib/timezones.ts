/**
 * `locations.timezone` was written at signup and then read by nothing — the
 * send scheduler compared `preferred_send_hour` straight against UTC, so a
 * host in Los Angeles who picked 10 AM had guests emailed at 3 AM local.
 *
 * The country picker that sets a property's zone is in propertyTime.ts; the
 * matching comparison lives in supabase/functions/process-reviews.
 */

/** The visitor's IANA zone, falling back to UTC where unavailable. */
export const browserTimezone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

/**
 * Today at the property, as midnight UTC: how every stay date is stored. Using
 * the current instant instead puts an evening stay west of London on tomorrow's
 * date, so it has "not checked out yet".
 */
export const propertyToday = (timezone: string, now: Date = new Date()): string => {
  let day = now.toISOString().slice(0, 10);
  try {
    day = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch { /* An unreadable zone keeps the UTC day. */ }
  return `${day}T00:00:00.000Z`;
};

/** The place a zone is named after ("Europe/Stockholm" → "Stockholm"), for short labels. */
export const timezoneCity = (timezone: string): string => timezone.split('/').pop()?.replace(/_/g, ' ') || 'UTC';

export const friendlySendHour = (hour: number): string => `${hour % 12 || 12}${hour < 12 ? ' am' : ' pm'}`;

/** "10:00" rendered for the picker label. */
export const formatHourInZone = (hour: number): string => `${String(hour).padStart(2, '0')}:00`;

/** Keep malformed legacy timezone values from crashing overview date rendering. */
export const safeTimezone = (timezone?: string): string => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone || 'UTC' });
    return timezone || 'UTC';
  } catch { return 'UTC'; }
};

export const formatInviteTime = (value?: string, timezone?: string): string => {
  if (!value || !Number.isFinite(Date.parse(value))) return '—';
  return new Intl.DateTimeFormat('en-US', { timeZone: safeTimezone(timezone), month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value));
};
