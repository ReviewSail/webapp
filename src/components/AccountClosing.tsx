import { useState } from 'react';
import { LogOut } from 'lucide-react';
import { deletionDay, useKeepAccount, type AccountDeletion } from '../lib/accountDeletion';
import { Button } from './ui/Button';
import { Notice } from './ui/Notice';
import { useToast } from './ui/Toast';

type Scheduled = NonNullable<AccountDeletion>;

/** Above every page, for administrators, while the account is scheduled for deletion. */
export function AccountClosingBanner({ deletion }: { deletion: Scheduled }) {
  const keep = useKeepAccount();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);

  const keepAccount = async () => {
    setBusy(true);
    try {
      await keep();
      toast.success('Your account is staying.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't keep the account. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const title = deletion.state === 'purging'
    ? 'Your account is being deleted.'
    : deletion.state === 'held'
      ? 'Deleting your account is on hold.'
      : `Your account will be deleted on ${deletionDay(deletion.scheduled_for)}.`;
  const detail = deletion.state === 'held'
    ? deletion.held_reason === 'plan_active'
      ? 'Your plan is active, so nothing is deleted. Cancel it in Billing, or keep your account.'
      : 'We couldn’t confirm your plan has ended. We’ll check again within the hour.'
    : deletion.state === 'scheduled'
      ? 'Until then, guests get no messages and your team can’t sign in.'
      : null;

  return (
    <Notice
      tone="critical"
      title={title}
      className="mb-6"
      action={deletion.state !== 'purging' && (
        <Button variant="secondary" size="sm" loading={busy} onClick={() => { void keepAccount(); }}>Keep my account</Button>
      )}
    >
      {detail}
    </Notice>
  );
}

/** In place of every page, for staff, while the account is scheduled for deletion. */
export function StaffClosingNotice({ deletion, onSignOut, signingOut }: {
  deletion: Scheduled; onSignOut: () => void; signingOut: boolean;
}) {
  return (
    <section aria-label="Account closing" className="mx-auto mt-4 max-w-md rounded-xl border border-line bg-card p-6">
      <h1 className="text-lg font-semibold text-ink">
        {deletion.state === 'purging' ? 'This account is being deleted' : 'This account is closing'}
      </h1>
      <p className="mt-2 text-sm text-ink-muted">
        {deletion.state === 'purging'
          ? 'An administrator asked to delete it, so there’s nothing to see here any more.'
          : `An administrator asked to delete it on ${deletionDay(deletion.scheduled_for)}. Until then you can’t see its guests or messages. If they keep the account, your access comes back.`}
      </p>
      <Button className="mt-5" variant="secondary" icon={LogOut} loading={signingOut} onClick={onSignOut}>Sign out</Button>
    </section>
  );
}
