import { useId, useRef, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { supabase } from '../../integrations/supabase/client';
import { checkPassword } from '../../integrations/supabase/checkPassword';
import { Button } from '../ui/Button';
import { useToast } from '../ui/Toast';

const MIN_LENGTH = 8;
const inputClass =
  'w-full rounded-xl border border-line bg-card py-2.5 px-3 text-sm text-ink focus:border-brand-500 focus:ring-brand-500 disabled:opacity-60';

/** Words for a refusal from supabase.auth.updateUser, matching the reset page. */
function refusal(code: string | undefined) {
  switch (code) {
    case 'weak_password':
      return 'Choose a stronger password that meets the account password policy.';
    case 'same_password':
      return 'Choose a password different from your current password.';
    case 'reauthentication_needed':
    case 'reauth_nonce_missing':
      return 'For your security, sign out, sign back in, then change your password.';
    default:
      return "We couldn't change your password. Try again.";
  }
}

/**
 * The Password row of Settings → Account. Closed, it shows dots and one
 * button; open, it asks for the current password first, so someone at an
 * unlocked computer can't lock the owner out.
 *
 * A successful change fires USER_UPDATED, and AuthContext then re-reads the
 * account and redraws the signed-in pages. The confirmation is a toast, which
 * sits above the pages and survives that.
 */
export function ChangePassword({ email, userId }: { email: string; userId: string }) {
  const { toast } = useToast();
  const ids = useId();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reset, setReset] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  const inFlight = useRef(false);

  const close = () => {
    setOpen(false);
    setCurrent('');
    setNext('');
    setShow(false);
    setError('');
    setReset('idle');
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (inFlight.current) return;
    setError('');
    if (next.length < MIN_LENGTH) return setError(`Password must be at least ${MIN_LENGTH} characters.`);
    if (next === current) return setError('Choose a password different from your current password.');

    inFlight.current = true;
    setBusy(true);
    try {
      const check = await checkPassword(email, current, userId);
      if (check !== 'ok') {
        setError(check === 'wrong' ? "That isn't your current password." : "We couldn't check your password. Try again.");
        return;
      }
      // EGRESS-COST: low — one authenticated password update.
      const { error: updateError } = await supabase.auth.updateUser({ password: next, current_password: current });
      if (updateError) {
        setError(refusal(updateError.code));
        return;
      }
      toast.success('Password changed.');
      close();
    } catch {
      setError("We couldn't change your password. Check your connection and try again.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const sendReset = async () => {
    if (reset === 'sending') return;
    setReset('sending');
    try {
      // EGRESS-COST: low — one recovery email, only on request.
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      setReset(resetError ? 'failed' : 'sent');
    } catch {
      setReset('failed');
    }
  };

  if (!open) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3.5">
        <div>
          <p className="text-xs font-semibold text-ink">Password</p>
          <p className="text-sm text-ink-muted" aria-hidden="true">••••••••••</p>
        </div>
        <Button variant="secondary" onClick={() => setOpen(true)}>Change password</Button>
      </div>
    );
  }

  return (
    <form onSubmit={save} className="max-w-sm space-y-3 py-3.5" noValidate>
      <div>
        <label htmlFor={`${ids}-current`} className="mb-1 block text-xs font-semibold text-ink">Current password</label>
        <input
          id={`${ids}-current`}
          type="password"
          autoComplete="current-password"
          autoFocus
          required
          disabled={busy}
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          className={inputClass}
        />
      </div>
      <div>
        <label htmlFor={`${ids}-new`} className="mb-1 block text-xs font-semibold text-ink">New password</label>
        <div className="relative">
          <input
            id={`${ids}-new`}
            type={show ? 'text' : 'password'}
            autoComplete="new-password"
            required
            minLength={MIN_LENGTH}
            disabled={busy}
            value={next}
            onChange={(e) => setNext(e.target.value)}
            placeholder={`At least ${MIN_LENGTH} characters`}
            className={`${inputClass} pr-11`}
          />
          <button
            type="button"
            onClick={() => setShow(!show)}
            aria-label={show ? 'Hide new password' : 'Show new password'}
            aria-pressed={show}
            className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-ink-faint hover:text-ink-muted"
          >
            {show ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {error && <p role="alert" className="text-sm text-critical">{error}</p>}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
        <Button type="submit" loading={busy} disabled={!current || !next}>Save new password</Button>
        <button type="button" onClick={close} disabled={busy} className="text-sm font-medium text-ink-muted hover:text-ink pointer-coarse:min-h-11">
          Cancel
        </button>
      </div>

      <p className="text-xs text-ink-muted">
        {reset === 'sent' ? (
          <span role="status">Reset link sent. Check your email.</span>
        ) : (
          <>
            Forgot it?{' '}
            <button
              type="button"
              onClick={() => { void sendReset(); }}
              disabled={reset === 'sending'}
              className="font-medium text-brand-700 hover:underline pointer-coarse:min-h-11"
            >
              Email me a reset link
            </button>
            {reset === 'failed' && <span role="alert" className="ml-1 text-critical">That didn't send. Try again.</span>}
          </>
        )}
      </p>
    </form>
  );
}
