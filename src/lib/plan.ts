import type { SubscriptionStatus } from '../context/ReviewSailContext';

export const PLAN_PRICE = '$15/mo';

/**
 * On the plan or its free trial. Automated sending and inviting teammates
 * both need this; the server checks the same two statuses.
 */
export const hasPlan = (status: SubscriptionStatus) => status === 'active' || status === 'trialing';
