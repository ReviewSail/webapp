import type { SubscriptionStatus } from '../context/ReviewSailContext';

export const PLAN_PRICE = '$15/mo';
/** The same price, in words, for sentences. */
export const PLAN_PRICE_MONTHLY = '$15 a month';
/** The free trial that starts when setup is finished (private.begin_free_trial). Nobody gets a second one. */
export const TRIAL_DAYS = 14;

/**
 * On the plan or its free trial. Automated sending and inviting teammates
 * both need this; the server checks the same two statuses.
 */
export const hasPlan = (status: SubscriptionStatus) => status === 'active' || status === 'trialing';

/**
 * What starting the plan is called. After a plan (`hadPlan`) it restarts; after
 * only the free trial it starts, and pays from the first day. One whose payment
 * failed still has its plan: it needs the billing portal.
 */
export const startPlanLabel = (status: SubscriptionStatus, hadPlan: boolean) =>
  status === 'past_due' ? 'Update payment' : status !== 'canceled' ? 'Start your free trial' : hadPlan ? 'Restart plan' : 'Start plan';
