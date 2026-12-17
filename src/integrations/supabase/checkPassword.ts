import { createClient } from '@supabase/supabase-js';
import { getSupabaseConfig } from './config';
import { withRobotCheck } from './robotCheck';

export type PasswordCheck = 'ok' | 'wrong' | 'failed';

/**
 * Checks that `password` is the signed-in person's current password, before
 * Settings → Account lets them choose a new one.
 *
 * It signs in on a separate, throwaway client. Signing in on the app's own
 * client would replace its session and fire SIGNED_IN at AuthContext; this
 * one keeps nothing and refreshes nothing, and ends the session it made.
 */
export async function checkPassword(email: string, password: string, userId: string): Promise<PasswordCheck> {
  const { url, key } = getSupabaseConfig(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY);
  const checker = withRobotCheck(createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      // Its own key, so it never shares storage with the app's client.
      storageKey: 'reviewsail-password-check',
    },
  }));
  try {
    // EGRESS-COST: low — one sign-in, only when someone submits the form.
    const { data, error } = await checker.auth.signInWithPassword({ email, password });
    if (error) return error.code === 'invalid_credentials' ? 'wrong' : 'failed';
    // End the session this made, so it doesn't linger on the server.
    await checker.auth.signOut({ scope: 'local' }).catch(() => {});
    return data.user?.id === userId ? 'ok' : 'failed';
  } catch {
    return 'failed';
  }
}
