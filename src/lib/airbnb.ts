/**
 * Airbnb's "Limiting host-imposed contracts and other requirements" (Help
 * Center article 4169, formerly the Off-Platform Policy): hosts may not ask
 * guests to review an Airbnb stay, or fill in a survey about it, on another
 * website, and from 20 Nov 2026 may not ask them for an email or phone at all.
 * ReviewSail's messages do the first, so Airbnb stays get none of them. The database enforces this
 * (public.message_send_is_due); the app only says so.
 */
export const isAirbnbStay = (source?: string | null): boolean => (source ?? '').trim().toLowerCase() === 'airbnb';

/** Airbnb's forwarding address, as in a1b2c3@guest.airbnb.com. */
const AIRBNB_EMAIL = /@([^@\s]+\.)?airbnb\.com$/i;
/** An Airbnb confirmation code: HM and eight letters or digits, as in HMKZ9N3RTA. */
const AIRBNB_CODE = /^HM[A-Z0-9]{8}$/i;

/**
 * A booking made on Airbnb, whatever source the host picked. Same rule as the
 * database (public.stay_looks_like_airbnb), which stores such a stay as Airbnb.
 */
export const looksLikeAirbnb = (email?: string | null, reference?: string | null): boolean =>
  AIRBNB_EMAIL.test((email ?? '').trim()) || AIRBNB_CODE.test((reference ?? '').trim());

export const AIRBNB_NOTE = 'Airbnb asks hosts to keep reviews and feedback for Airbnb stays on Airbnb, so ReviewSail doesn’t message those guests.';

/** Setup leads with what works, then the limit, then what to do instead. */
export const AIRBNB_SETUP_NOTE = `Booking.com and direct guests get all of this. ${AIRBNB_NOTE} Ask them for an Airbnb review in Airbnb’s own messages instead.`;
