/**
 * "Email me a test" works before an owner has a plan, but only for a test stay
 * whose guest email is the signed-in person's own. Pure, so Vitest covers it.
 *
 * The database checks the same thing again when the email is claimed
 * (public.claim_message_send), with a limit of 3 test emails a day per account.
 */
const normal = (email: string | null | undefined): string => (email ?? '').trim().toLowerCase();

export function isOwnTestSend(
  order: { source?: string | null },
  customer: { email?: string | null },
  callerEmail: string | null | undefined,
): boolean {
  const own = normal(callerEmail);
  return order.source === 'reviewsail_test' && own !== '' && normal(customer.email) === own;
}
