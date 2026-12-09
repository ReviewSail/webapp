/**
 * The guest details link: a secret per-property address a host pastes into
 * direct-booking confirmations, where guests add their own stay. The database
 * (public.add_stay_from_guest_link) checks everything again; these checks only
 * tell the guest what to fix before sending.
 */
export const GUEST_LINK_CODE = /^[0-9a-f]{16}$/;

export function guestLinkPath(code?: string | null): string {
  return code && GUEST_LINK_CODE.test(code) ? `/stay/${code}` : '';
}

export type GuestStayForm = { firstName: string; lastName: string; email: string; phone: string; checkin: string; checkout: string };
export type GuestStayIssues = Partial<Record<keyof GuestStayForm, string>>;

export const MAX_NIGHTS = 60;
const DAY = 86_400_000;
const dayNumber = (iso: string): number | null =>
  /^\d{4}-\d{2}-\d{2}$/.test(iso) && Number.isFinite(Date.parse(`${iso}T00:00:00Z`)) ? Date.parse(`${iso}T00:00:00Z`) / DAY : null;

/** `today` is the guest's YYYY-MM-DD; the database checks against the property's own day. */
export function guestStayIssues(form: GuestStayForm, today: string): GuestStayIssues {
  const issues: GuestStayIssues = {};
  if (!form.firstName.trim()) issues.firstName = 'Add your first name.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) issues.email = 'Check your email address.';
  const digits = form.phone.replace(/\D/g, '');
  if (form.phone.trim() && (digits.length < 7 || digits.length > 15)) issues.phone = 'Check your phone number.';
  const checkin = dayNumber(form.checkin);
  const checkout = dayNumber(form.checkout);
  const now = dayNumber(today);
  if (checkin === null) issues.checkin = 'Add your check-in date.';
  if (checkout === null) issues.checkout = 'Add your check-out date.';
  else if (checkin !== null && checkout < checkin) issues.checkout = 'Check-out must be on or after check-in.';
  else if (checkin !== null && checkout - checkin > MAX_NIGHTS) issues.checkout = `Stays over ${MAX_NIGHTS} nights can’t be added here.`;
  else if (now !== null && checkout < now) issues.checkout = 'This stay has already ended.';
  else if (now !== null && checkout > now + 365) issues.checkout = 'Check-out must be within a year.';
  return issues;
}
