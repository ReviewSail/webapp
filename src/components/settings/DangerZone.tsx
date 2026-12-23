import { useId, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Dialog from '@radix-ui/react-dialog';
import { addDays } from 'date-fns';
import { AlertTriangle, X } from 'lucide-react';
import { supabase } from '../../integrations/supabase/client';
import { useAuth } from '../../context/AuthContext';
import { useReviewSail } from '../../context/ReviewSailContext';
import {
  confirmationMatches, confirmationWord, deletionDay, GRACE_DAYS, planBlocksDeletion,
  readDeletionRefusal, refreshAccountDeletion, useAccountDeletion, useKeepAccount,
} from '../../lib/accountDeletion';
import { CardHeader } from '../ui/Card';
import { Button } from '../ui/Button';
import { useToast } from '../ui/Toast';
import { useSavedNames } from './savedNames';

const inputClass =
  'w-full rounded-xl border border-line bg-card py-2.5 px-3 text-sm text-ink focus:border-brand-500 focus:ring-brand-500 disabled:opacity-60';

/**
 * The last card on Settings → Account: leaving the team, and (for admins)
 * deleting the account. Each action opens a confirmation first.
 */
export function DangerZone({ admin }: { admin: boolean }) {
  const { accountId } = useAuth();
  // An administrator can leave only while another one stays.
  // EGRESS-COST: low — a head-only count of the account's administrators.
  const admins = useQuery({
    queryKey: ['account', 'admins', accountId],
    enabled: admin && !!accountId,
    queryFn: async () => {
      const { count, error } = await supabase.from('users').select('id', { count: 'exact', head: true })
        .eq('account_id', accountId!).eq('role', 'admin');
      if (error) throw new Error("Couldn't check the team.");
      return count ?? 0;
    },
  });
  const canLeave = !admin || (admins.data ?? 0) > 1;

  return (
    <section aria-label="Danger zone" className="rounded-xl border border-critical/40 bg-card p-6 dark:border-critical/70">
      <CardHeader icon={AlertTriangle} tone="red" title="Danger zone" />
      <div className="mt-4 divide-y divide-line border-y border-line">
        {canLeave && <LeaveTeam />}
        {admin && <DeleteAccount />}
      </div>
    </section>
  );
}

function Row({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4">
      <div className="min-w-0 flex-1 basis-64">
        <p className="text-sm font-semibold text-ink">{title}</p>
        <p className="mt-0.5 text-sm text-ink-muted">{children}</p>
      </div>
      {action}
    </div>
  );
}

function ConfirmDialog({ open, onOpenChange, title, busy, children }: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; busy: boolean; children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={next => { if (!busy) onOpenChange(next); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-ink/60 backdrop-blur-sm animate-fade-in" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[90dvh] w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-line bg-card p-6 shadow-2xl">
          <div className="flex items-start justify-between gap-3">
            <Dialog.Title className="text-lg font-bold text-ink">{title}</Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                disabled={busy}
                className="-m-1 rounded-lg p-1 text-ink-faint hover:bg-canvas pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                aria-label="Close"
              >
                <X className="mx-auto h-4 w-4" />
              </button>
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function LeaveTeam() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState('');

  const leave = async () => {
    setLeaving(true);
    setError('');
    try {
      // EGRESS-COST: low — one RPC that removes the caller's own membership.
      const { error: rpcError } = await supabase.rpc('leave_team');
      if (rpcError) {
        setError(rpcError.message?.includes('last_admin')
          ? 'You’re the only administrator. Make someone else an administrator first, or delete the account.'
          : "Couldn't leave the team. Try again.");
        return;
      }
      // Nothing is left to see, so this device signs out.
      await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
      toast.success('You’ve left the team.');
      navigate('/login', { replace: true });
    } catch {
      setError("Couldn't leave the team. Check your connection and try again.");
    } finally {
      setLeaving(false);
    }
  };

  return (
    <>
      <Row title="Leave this team" action={<Button variant="dangerOutline" onClick={() => setOpen(true)}>Leave team</Button>}>
        You lose access straight away. The account and its data stay.
      </Row>
      <ConfirmDialog open={open} onOpenChange={next => { setOpen(next); setError(''); }} title="Leave this team?" busy={leaving}>
        <Dialog.Description className="mt-3 text-sm text-ink-muted">
          You’ll lose access straight away and be signed out. The account, its guests and its messages stay.
          To come back, an administrator can invite you again.
        </Dialog.Description>
        {error && <p role="alert" className="mt-3 text-sm text-critical">{error}</p>}
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <Dialog.Close asChild><Button variant="secondary" disabled={leaving}>Cancel</Button></Dialog.Close>
          <Button variant="danger" loading={leaving} onClick={() => { void leave(); }}>Leave team</Button>
        </div>
      </ConfirmDialog>
    </>
  );
}

function DeleteAccount() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const keep = useKeepAccount();
  const deletion = useAccountDeletion();
  const { subscriptionStatus, hasStripePlan, cancelAtPeriodEnd, currentPeriodEnd } = useReviewSail();
  const { query: names } = useSavedNames(true);
  const [open, setOpen] = useState(false);
  const [keeping, setKeeping] = useState(false);

  const keepAccount = async () => {
    setKeeping(true);
    try {
      await keep();
      toast.success('Your account is staying.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't keep the account. Try again.");
    } finally {
      setKeeping(false);
    }
  };

  const scheduled = deletion.data;
  if (scheduled) {
    return (
      <Row
        title="Delete account"
        action={scheduled.state !== 'purging' && (
          <Button variant="secondary" loading={keeping} onClick={() => { void keepAccount(); }}>Keep my account</Button>
        )}
      >
        {scheduled.state === 'purging'
          ? 'Deleting the account has started.'
          : scheduled.state === 'held'
            ? scheduled.held_reason === 'plan_active'
              ? 'On hold while your plan is active. Cancel it in Billing, or keep your account.'
              : 'On hold until we can confirm your plan has ended.'
            : `Scheduled for ${deletionDay(scheduled.scheduled_for)}. Until then, guests get no messages and your team can’t sign in.`}
      </Row>
    );
  }

  if (planBlocksDeletion(subscriptionStatus, hasStripePlan)) {
    // Still paid up after cancelling: nothing to do but wait for the end.
    const ending = subscriptionStatus === 'active' && cancelAtPeriodEnd && currentPeriodEnd;
    return (
      <Row
        title="Delete account"
        action={!ending && (
          <Button variant="secondary" onClick={() => navigate('/settings?tab=billing')}>Go to Billing</Button>
        )}
      >
        {ending
          ? `Your plan ends on ${deletionDay(currentPeriodEnd)}. You can delete the account after that.`
          : 'Cancel your plan in Billing first. You can delete the account once it has ended.'}
      </Row>
    );
  }

  return (
    <>
      <Row
        title="Delete account"
        action={(
          <Button variant="dangerOutline" disabled={names.isPending || deletion.isPending} onClick={() => setOpen(true)}>
            Delete account
          </Button>
        )}
      >
        {`Deletes everything ${GRACE_DAYS} days after you confirm: properties, guests, messages and everyone’s access.`}
      </Row>
      {open && <DeleteDialog business={names.data?.business ?? null} onClose={() => setOpen(false)} />}
    </>
  );
}

function DeleteDialog({ business, onClose }: { business: string | null; onClose: () => void }) {
  const ids = useId();
  const client = useQueryClient();
  const { accountId } = useAuth();
  const { toast } = useToast();
  const word = confirmationWord(business);
  const [typed, setTyped] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ready = confirmationMatches(typed, word) && password.length > 0;
  const day = deletionDay(addDays(new Date(), GRACE_DAYS));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError('');
    try {
      // EGRESS-COST: low — one call; the function checks everything again.
      const { data, error: callError } = await supabase.functions.invoke('delete-account', {
        body: { confirm: typed, password },
      });
      if (callError) {
        const refusal = await readDeletionRefusal(callError);
        if (refusal.code === 'wrong_password') setPassword('');
        setError(refusal.message);
        return;
      }
      await refreshAccountDeletion(client, accountId);
      toast.success(`Your account will be deleted on ${deletionDay(data?.scheduled_for ?? addDays(new Date(), GRACE_DAYS))}.`);
      onClose();
    } catch {
      setError('We couldn’t schedule the deletion. Nothing was deleted. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ConfirmDialog open onOpenChange={next => { if (!next) onClose(); }} title={business ? `Delete ${business}?` : 'Delete this account?'} busy={busy}>
      <form onSubmit={submit} noValidate>
        <Dialog.Description className="mt-3 text-sm text-ink">
          On {day} we delete:
        </Dialog.Description>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink">
          <li>every property and its settings</li>
          <li>all stays and guests</li>
          <li>messages and guest feedback</li>
          <li>everyone’s access, including yours</li>
        </ul>
        <p className="mt-3 text-sm text-ink-muted">
          Until then, guests get no messages and your team can’t sign in. You can keep the account any time before {day}.
        </p>
        <div className="mt-5 space-y-4">
          <div>
            <label htmlFor={`${ids}-confirm`} className="mb-1 block text-xs font-semibold text-ink">
              Type <span className="font-mono">{word}</span> to confirm
            </label>
            <input
              id={`${ids}-confirm`}
              type="text"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              disabled={busy}
              value={typed}
              onChange={event => setTyped(event.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor={`${ids}-password`} className="mb-1 block text-xs font-semibold text-ink">Your password</label>
            <input
              id={`${ids}-password`}
              type="password"
              autoComplete="current-password"
              disabled={busy}
              value={password}
              onChange={event => setPassword(event.target.value)}
              className={inputClass}
            />
          </div>
        </div>
        {error && <p role="alert" className="mt-3 text-sm text-critical">{error}</p>}
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <Dialog.Close asChild><Button type="button" variant="secondary" disabled={busy}>Cancel</Button></Dialog.Close>
          <Button type="submit" variant="danger" loading={busy} disabled={!ready}>Delete account</Button>
        </div>
      </form>
    </ConfirmDialog>
  );
}
