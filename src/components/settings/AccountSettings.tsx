import { useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { HelpCircle, KeyRound, LogOut, Mail, RefreshCw, User as UserIcon } from 'lucide-react';
import { supabase } from '../../integrations/supabase/client';
import { useAuth } from '../../context/AuthContext';
import { isAdmin } from '../../lib/roles';
import { businessName, NAME_MAX, personName } from '../../lib/names';
import { SUPPORT_EMAIL } from '../../lib/support';
import { CardHeader } from '../ui/Card';
import { Button } from '../ui/Button';
import { useToast } from '../ui/Toast';
import { AppearanceSettings } from './AppearanceSettings';
import { ChangePassword } from './ChangePassword';

/** Card's surface, on a <section> so each card is a named region. */
const card = 'rounded-xl border border-line bg-card p-6';
const inputClass =
  'w-full rounded-xl border border-line bg-card py-2.5 px-3 text-sm text-ink focus:border-brand-500 focus:ring-brand-500 disabled:opacity-60';

type Saved = { person: string | null; business: string | null };

/** Words for a refusal from set_my_name / set_business_name. */
function saveRefusal(message: string | undefined) {
  if (message?.includes('name_too_long')) return `Keep names to ${NAME_MAX} characters or fewer.`;
  if (message?.includes('name_required')) return 'Enter a business name.';
  if (message?.includes('not_admin')) return 'Only administrators can change the business name.';
  return "Couldn't save. Try again.";
}

/** Settings → Account: names, sign-in, appearance, and how to reach us. */
export function AccountSettings() {
  const { role } = useAuth();
  const admin = isAdmin(role);
  return (
    <div className="space-y-6">
      <YourDetails admin={admin} />
      <SignIn admin={admin} />
      <AppearanceSettings />
      <HelpAndData admin={admin} />
    </div>
  );
}

function YourDetails({ admin }: { admin: boolean }) {
  const { user, accountId } = useAuth();
  const client = useQueryClient();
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

  return (
    <section aria-label="Your details" className={card}>
      <CardHeader
        icon={UserIcon}
        title="Your details"
        description={admin ? 'How you and your business appear to your team and in emails.' : 'How you appear to your team.'}
      />
      {query.isPending ? (
        <div className="flex justify-center py-6">
          <RefreshCw className="h-5 w-5 animate-spin text-ink-faint" aria-label="Loading your details" />
        </div>
      ) : query.isError ? (
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="text-sm text-ink-muted">Couldn't load your details.</p>
          <Button variant="secondary" size="sm" onClick={() => { void query.refetch(); }}>Try again</Button>
        </div>
      ) : (
        <DetailsForm
          admin={admin}
          saved={query.data}
          onSaved={(next) => {
            client.setQueryData<Saved>(key, (old) => ({ ...(old ?? query.data), ...next }));
            // The Team list shows names too.
            if ('person' in next) void client.invalidateQueries({ queryKey: ['team'] });
          }}
        />
      )}
    </section>
  );
}

function DetailsForm({ admin, saved, onSaved }: { admin: boolean; saved: Saved; onSaved: (next: Partial<Saved>) => void }) {
  const { toast } = useToast();
  const ids = useId();
  const [person, setPerson] = useState(saved.person ?? '');
  const [business, setBusiness] = useState(saved.business ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const personChanged = person.trim() !== (saved.person ?? '');
  const businessChanged = admin && business.trim() !== (saved.business ?? '');
  const shownBusiness = business.trim();

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || (!personChanged && !businessChanged)) return;
    setError('');
    if (businessChanged && !shownBusiness) return setError('Enter a business name.');

    setSaving(true);
    try {
      if (personChanged) {
        // EGRESS-COST: low — one RPC that updates the caller's own row.
        const { data, error: rpcError } = await supabase.rpc('set_my_name', { p_name: person.trim() });
        if (rpcError) return setError(saveRefusal(rpcError.message));
        const stored = personName(data as string | null);
        setPerson(stored ?? '');
        onSaved({ person: stored });
      }
      if (businessChanged) {
        // EGRESS-COST: low — one RPC that updates the caller's account name.
        const { data, error: rpcError } = await supabase.rpc('set_business_name', { p_name: shownBusiness });
        if (rpcError) return setError(saveRefusal(rpcError.message));
        const stored = businessName(data as string | null);
        setBusiness(stored ?? '');
        onSaved({ business: stored });
      }
      toast.success('Saved.');
    } catch {
      setError("Couldn't save. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="mt-5 space-y-5" noValidate>
      <div className={admin ? 'grid gap-5 sm:grid-cols-2' : 'grid gap-5 sm:max-w-sm'}>
        <div>
          <label htmlFor={`${ids}-person`} className="mb-1 block text-xs font-semibold text-ink">Your name</label>
          <input
            id={`${ids}-person`}
            type="text"
            autoComplete="name"
            maxLength={NAME_MAX}
            disabled={saving}
            value={person}
            onChange={(e) => setPerson(e.target.value)}
            placeholder="e.g. Anna Berg"
            className={inputClass}
          />
          {admin && <p className="mt-1.5 text-xs text-ink-muted">Your team sees this, and emails to you start with it.</p>}
        </div>
        {admin && (
          <div>
            <label htmlFor={`${ids}-business`} className="mb-1 block text-xs font-semibold text-ink">Business name</label>
            <input
              id={`${ids}-business`}
              type="text"
              autoComplete="organization"
              maxLength={NAME_MAX}
              disabled={saving}
              value={business}
              onChange={(e) => setBusiness(e.target.value)}
              placeholder="e.g. Lakeside Cabins"
              className={inputClass}
            />
            <p className="mt-1.5 text-xs text-ink-muted">
              {shownBusiness
                ? `Team invites say “Join ${shownBusiness} on ReviewSail”.`
                : 'Team invites say “Join the team on ReviewSail” until you add one.'}
            </p>
          </div>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-critical">{error}</p>}
      <Button type="submit" loading={saving} disabled={!personChanged && !businessChanged}>Save</Button>
    </form>
  );
}

function SignIn({ admin }: { admin: boolean }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState<'local' | 'global' | null>(null);

  // "Sign out" ends this device's session; "on all devices" ends every one.
  // supabase-js signs out everywhere unless told otherwise.
  const signOut = async (scope: 'local' | 'global') => {
    if (signingOut) return;
    setSigningOut(scope);
    try {
      // EGRESS-COST: low — explicit sign-out.
      const { error } = await supabase.auth.signOut({ scope });
      if (error) throw error;
      navigate('/login', { replace: true });
    } catch {
      toast.error("Couldn't sign out. Try again.");
    } finally {
      setSigningOut(null);
    }
  };

  return (
    <section aria-label="Sign-in" className={card}>
      <CardHeader icon={KeyRound} title="Sign-in" />
      <div className="mt-4 divide-y divide-line border-y border-line">
        <div className="py-3.5">
          <p className="text-xs font-semibold text-ink">Email</p>
          <p className="text-sm text-ink-muted">
            <span className="break-all">{user?.email ?? 'This device'}</span>
            <span className="ml-2 inline-block rounded-full bg-brand-50 px-2 py-px align-[1px] text-xs font-semibold text-brand-700">
              {admin ? 'Administrator' : 'Staff'}
            </span>
          </p>
        </div>
        {user?.email && <ChangePassword email={user.email} userId={user.id} />}
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2">
        <Button variant="secondary" icon={LogOut} loading={signingOut === 'local'} disabled={!!signingOut} onClick={() => { void signOut('local'); }}>
          Sign out
        </Button>
        <button
          type="button"
          disabled={!!signingOut}
          onClick={() => { void signOut('global'); }}
          className="text-sm font-medium text-brand-700 hover:underline disabled:opacity-50 pointer-coarse:min-h-11"
        >
          {signingOut === 'global' ? 'Signing out…' : 'Sign out on all devices'}
        </button>
      </div>
    </section>
  );
}

function HelpAndData({ admin }: { admin: boolean }) {
  const mailto = `mailto:${SUPPORT_EMAIL}`;
  return (
    <section aria-label="Help and your data" className={card}>
      <CardHeader icon={HelpCircle} title="Help and your data" />
      <p className="mt-4 text-sm text-ink">
        Questions or something not working? Email us at{' '}
        <a href={mailto} className="font-medium text-brand-700 hover:underline">{SUPPORT_EMAIL}</a>.
      </p>
      <p className="mt-2 text-sm text-ink-muted">
        {admin
          ? 'To get a copy of your data, or to delete your account, email us from the address you sign in with. We’ll check with you before anything is deleted.'
          : 'To stop using ReviewSail, ask an administrator on your team to remove you.'}
      </p>
      <a
        href={mailto}
        className="mt-5 inline-flex h-9 items-center gap-2 rounded-lg border border-line bg-card px-3.5 text-sm font-medium text-ink hover:bg-canvas pointer-coarse:min-h-11"
      >
        <Mail className="h-4 w-4" aria-hidden="true" />
        Email us
      </a>
    </section>
  );
}
