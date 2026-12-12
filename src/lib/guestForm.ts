import { validateRow, type ReservationSource } from './csvImport';

/** One guest's stay as a host types it: on Add guests, or when editing a guest. */
export type GuestFormValues = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  checkinDate: string;
  expectedArrival: string;
  checkoutDate: string;
  source: ReservationSource | '';
};

/**
 * The first thing wrong with a guest typed by hand, or null if it can be saved.
 * Adding and editing use the same rules as the spreadsheet upload, so a guest
 * entered by hand can't slip past a check the upload enforces.
 */
export function guestFormError(values: GuestFormValues, today: Date = new Date()): string | null {
  // The upload accepts a missing surname; a guest typed by hand needs both.
  if (!values.firstName.trim() || !values.lastName.trim()) return 'First and last name are both required.';
  const { issues } = validateRow({
    lineNumber: 0,
    firstName: values.firstName.trim(),
    lastName: values.lastName.trim(),
    email: values.email.trim() || null,
    phone: values.phone.trim() || null,
    checkoutDate: values.checkoutDate || null,
    checkinDate: values.checkinDate || null,
    // An arrival time only means something with a check-in date.
    expectedArrival: values.checkinDate ? values.expectedArrival || null : null,
    source: values.source || null,
    raw: {},
  }, today);
  const blocker = issues.find(issue => issue.level === 'error');
  // In the form's own order, so the first problem shown is the highest one. A
  // date picker can't hold an unreadable date, only an empty one: say that.
  if (blocker) return !values.checkoutDate && blocker.message === 'Missing or unreadable check-out date'
    ? 'Choose the check-out date.' : blocker.message;
  if (!values.source) return 'Choose where this guest booked.';
  return null;
}
