import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../integrations/supabase/client';
import { useAuth } from '../../context/AuthContext';
import { businessName, personName } from '../../lib/names';

export type Saved = { person: string | null; business: string | null };

/** The caller's name, and the business name for admins. Shared by Your details and the Danger zone. */
export function useSavedNames(admin: boolean) {
  const { user, accountId } = useAuth();
  const key = ['account', user?.id, admin ? 'admin' : 'staff'];
  // EGRESS-COST: low — one name, plus the account's name for admins; cached.
  const query = useQuery({
    queryKey: key,
    enabled: !!user,
    queryFn: async (): Promise<Saved> => {
      const me = await supabase.from('users').select('full_name').eq('id', user!.id).single();
      if (me.error) throw new Error("Couldn't load your details.");
      // Only admins can read accounts (RLS), and only they can rename it.
      let business: string | null = null;
      if (admin && accountId) {
        const account = await supabase.from('accounts').select('name').eq('id', accountId).single();
        if (account.error) throw new Error("Couldn't load your details.");
        business = businessName(account.data.name as string | null);
      }
      return { person: personName(me.data.full_name as string | null), business };
    },
  });
  return { query, key };
}
