/**
 * Check-in and check-out are calendar days, not moments. They are saved as
 * midnight UTC, and the sender reads them back as UTC days, so showing one in
 * the viewer's own timezone moves it a day earlier anywhere west of Greenwich.
 */

/** A saved stay date as the day that was entered, e.g. "Nov 29, 2026". */
export const formatStayDate = (value?: string | null): string => {
  if (!value || !Number.isFinite(Date.parse(value))) return '—';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric',
  }).format(new Date(value));
};

/**
 * Today on the viewer's calendar, as a date input expects it (YYYY-MM-DD).
 * `toISOString` gives the UTC day, which is already tomorrow on an American
 * evening and still yesterday just after midnight in Europe.
 */
export const localToday = (now: Date = new Date()): string => {
  const twoDigits = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${twoDigits(now.getMonth() + 1)}-${twoDigits(now.getDate())}`;
};

/** A saved stay date as a date input expects it (YYYY-MM-DD): its UTC day, as saved. */
export const stayDateInput = (value?: string | null): string => {
  if (!value || !Number.isFinite(Date.parse(value))) return '';
  return new Date(value).toISOString().slice(0, 10);
};
