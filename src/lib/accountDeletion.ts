import { format } from 'date-fns';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../integrations/supabase/client';
import { useAuth } from '../context/AuthContext';
import { businessName } from './names';

/** Days between confirming and the purge; schedule_account_deletion() sets it. */
export const GRACE_DAYS = 14;

/** Plan states that still bill, or could. Deleting waits until none applies. */
const LIVE_PLAN = ['active', 'trialing', 'past_due', 'unpaid', 'incomplete', 'paused'];
/** The free trial that setup starts has no plan at Stripe behind it, so it bills nothing. */
export const planBlocksDeletion = (status: string | null | undefined, hasStripePlan = true) =>
  LIVE_PLAN.includes(status ?? '') && !(status === 'trialing' && !hasStripePlan);

/** What an administrator types to confirm: the business name they chose, or DELETE. */
export const confirmationWord = (name: string | null | undefined) => businessName(name) ?? 'DELETE';

const normalize = (value: string) => value.normalize('NFC').trim().replace(/\s+/g, ' ');
export const confirmationMatches = (typed: string, expected: string) => normalize(typed) === normalize(expected);

/** "Saturday 26 December". */
export const deletionDay = (when: string | Date) => format(new Date(when), 'EEEE d MMMM');

export type AccountDeletion = {
  state: 'scheduled' | 'held' | 'purging';
  scheduled_for: string;
  held_reason: 'plan_active' | 'billing_unchecked' | null;
} | null;

const deletionKey = (accountId: string | null) => ['account', 'deletion', accountId];

/** The account's scheduled deletion, for admins and staff alike. null when there is none. */
export function useAccountDeletion() {
  const { accountId } = useAuth();
  return useQuery({
    queryKey: deletionKey(accountId),
    enabled: !!accountId,
    // EGRESS-COST: low — one small row for the caller's own account; cached.
    queryFn: async (): Promise<AccountDeletion> => {
      const { data, error } = await supabase.rpc('my_account_deletion');
      if (error) throw new Error("Couldn't check the account.");
      return (data as AccountDeletion) ?? null;
    },
  });
}

/** "Keep my account": cancels a scheduled deletion and refreshes everyone's view of it. */
export function useKeepAccount() {
  const client = useQueryClient();
  const { accountId } = useAuth();
  return async () => {
    const { error } = await supabase.rpc('cancel_account_deletion');
    if (error) {
      throw new Error(error.message?.includes('deletion_in_progress')
        ? 'It’s too late to keep the account: deleting it has started.'
        : "Couldn't keep the account. Try again.");
    }
    await client.invalidateQueries({ queryKey: deletionKey(accountId) });
  };
}

export const refreshAccountDeletion = (client: ReturnType<typeof useQueryClient>, accountId: string | null) =>
  client.invalidateQueries({ queryKey: deletionKey(accountId) });

/** The code and words a refused delete-account call came back with. */
export async function readDeletionRefusal(error: any): Promise<{ code: string | null; message: string }> {
  try {
    const body = await error?.context?.json?.();
    if (body?.error) return { code: typeof body.code === 'string' ? body.code : null, message: body.error };
  } catch {
    // Body already read, or not JSON.
  }
  return { code: null, message: 'We couldn’t schedule the deletion. Nothing was deleted. Try again.' };
}
