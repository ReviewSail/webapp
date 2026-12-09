/**
 * Airbnb's Off-Platform Policy: hosts may not ask guests to review an Airbnb
 * stay, or fill in a survey about it, outside Airbnb. ReviewSail's messages do
 * both, so Airbnb stays get none of them. The database enforces this
 * (public.message_send_is_due); the app only says so.
 */
export const isAirbnbStay = (source?: string | null): boolean => (source ?? '').trim().toLowerCase() === 'airbnb';

export const AIRBNB_NOTE = 'Airbnb guests get nothing from ReviewSail. Airbnb doesn’t allow review requests or surveys outside Airbnb.';
