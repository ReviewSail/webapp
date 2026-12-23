import type { SubscriptionStatus } from '../context/ReviewSailContext';

export const PLAN_PRICE = '$15/mo';
/** The same price, in words, for sentences. */
export const PLAN_PRICE_MONTHLY = '$15 a month';
/** A first checkout's free trial (create-checkout-session). Nobody gets a second one. */
export const TRIAL_DAYS = 14;

/**
 * On the plan or its free trial. Automated sending and inviting teammates
 * both need this; the server checks the same two statuses.
 */
export const hasPlan = (status: SubscriptionStatus) => status === 'active' || status === 'trialing';

/**
 * What starting the plan is called. Checkout gives the free trial only to an
 * account that never had a plan, so one that ended restarts and pays. One
 * whose payment failed still has its plan: it needs the billing portal.
 */
export const startPlanLabel = (status: SubscriptionStatus) =>
  status === 'past_due' ? 'Update payment' : status === 'canceled' ? 'Restart plan' : 'Start your free trial';
