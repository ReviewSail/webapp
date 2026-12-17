/** What this account may send to guests and has sent (public.my_sending_limits). */
export type SendingLimits = {
  emailsToday: number; emailsPerDay: number;
  textsToday: number; textsPerDay: number;
  textsThisMonth: number; textsPerMonth: number;
};

const FIELDS = ['emailsToday', 'emailsPerDay', 'textsToday', 'textsPerDay', 'textsThisMonth', 'textsPerMonth'] as const;

export const readSendingLimits = (data: unknown): SendingLimits | null => {
  const row = data as Record<string, unknown> | null | undefined;
  if (!row || typeof row !== 'object' || FIELDS.some(field => typeof row[field] !== 'number')) return null;
  return Object.fromEntries(FIELDS.map(field => [field, row[field]])) as SendingLimits;
};

/** The notice at a limit: what stopped, and what guests get instead. */
export const limitNotice = (limits: SendingLimits | null | undefined): { title: string; description: string } | null => {
  if (!limits) return null;
  if (limits.emailsToday >= limits.emailsPerDay) {
    return {
      title: 'You’ve reached your email limit',
      description: `Your account can send ${limits.emailsPerDay} emails in 24 hours. Messages wait until there’s room again, so a check-in during a stay can be missed.`,
    };
  }
  // No texts in the plan is not a limit reached; Settings says that texts need the paid plan.
  const reached = limits.textsPerDay > 0 && limits.textsToday >= limits.textsPerDay ? `${limits.textsPerDay} texts in 24 hours`
    : limits.textsPerMonth > 0 && limits.textsThisMonth >= limits.textsPerMonth ? `${limits.textsPerMonth} texts in 30 days` : null;
  return reached ? {
    title: 'You’ve reached your text limit',
    description: `Your account can send ${reached}. Until there’s room again, guests get an email instead, if emails are on, and guests with only a phone number get nothing.`,
  } : null;
};
