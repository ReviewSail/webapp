import { isAirbnbStay } from './airbnb';
import type { ReviewRequest } from '../context/ReviewSailContext';

/**
 * Which invites a host may send or resend by hand. This is a courtesy check,
 * not the control: process-reviews and the database enforce the same rule,
 * since the dashboard is not the only thing that can call them. Keep the two
 * in step. Airbnb stays are never messaged (lib/airbnb).
 */
export const RESENDABLE_STATUSES: ReadonlyArray<ReviewRequest['status']> = ['pending', 'sent'];

export const canResendRequest = (status: ReviewRequest['status'], source?: string | null): boolean =>
  RESENDABLE_STATUSES.includes(status) && !isAirbnbStay(source);
