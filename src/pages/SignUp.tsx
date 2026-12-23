import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { MailCheck } from 'lucide-react';
import { supabase } from '../integrations/supabase/client';
import { SailMark } from '../components/brand/SailMark';
import { LockScreen } from '../components/dashboard/GuestPhone';
import { Button } from '../components/ui/Button';
import { PLAN_PRICE_MONTHLY, TRIAL_DAYS } from '../lib/plan';
import { cn } from '../lib/utils';
import { composeOwnerAlert } from '../../supabase/functions/owner-feedback-alerts/alertEmail';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** The alert email's own words, so this example can't drift from the real one. */
const ALERT = composeOwnerAlert({ property: '', inboxUrl: '', issueId: 'example' }).subject;
type AuthProblem = { code?: string; message: string };

/** Supabase's own words only where they tell the host what to do. */
const signUpProblem = ({ code, message }: AuthProblem) =>
  code === 'user_already_exists' || code === 'email_exists' ? 'There’s already an account with this email. Sign in instead.'
  : code?.startsWith('over_') ? 'Too many tries. Wait a few minutes and try again.'
  : ['weak_password', 'captcha_failed'].includes(code ?? '') ? message
  : 'We couldn’t create your account. Try again in a minute.';

/** Creating an account: the form, then "Check your email". The link in that email opens `emailRedirectTo`. */
export function SignUp({ emailRedirectTo, onSignIn }: { emailRedirectTo: string; onSignIn: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [problems, setProblems] = useState<{ email?: string; password?: string }>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState('');
  const [sentAgain, setSentAgain] = useState(false);
  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (sentTo) heading.current?.focus(); }, [sentTo]);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const address = email.trim();
    const found = {
      ...(!EMAIL.test(address) && { email: 'Check this email address. It should look like you@example.com.' }),
      ...(password.length < 8 && { password: 'Use at least 8 characters.' }),
    };
    setProblems(found);
    setError('');
    if (found.email) { emailInput.current?.focus(); return; }
    if (found.password) { passwordInput.current?.focus(); return; }
    setBusy(true);
    try {
      // EGRESS-COST: low — one sign-up per explicit submission, no table reads.
      const { error: refused } = await supabase.auth.signUp({ email: address, password, options: { emailRedirectTo } });
      if (refused) { setError(signUpProblem(refused)); return; }
      setPassword('');
      setSentAgain(false);
      setSentTo(address);
    } catch {
      setError('We couldn’t create your account. Check your connection and try again.');
    } finally { setBusy(false); }
  };

  const sendAgain = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    setSentAgain(false);
    try {
      // EGRESS-COST: low — one email per click; Supabase limits how often.
      const { error: refused } = await supabase.auth.resend({ type: 'signup', email: sentTo, options: { emailRedirectTo } });
      if (!refused) setSentAgain(true);
      else setError(refused.code?.startsWith('over_') ? 'Wait a minute, then send it again.'
        : refused.code === 'captcha_failed' ? refused.message : 'We couldn’t send it again. Try again in a minute.');
    } catch {
      setError('We couldn’t send it again. Check your connection and try again.');
    } finally { setBusy(false); }
  };

  const label = 'mb-1.5 block text-sm font-semibold text-ink';
  const input = 'h-12 w-full rounded-[10px] border border-brand-200 bg-card px-3.5 text-base text-ink aria-[invalid=true]:border-critical';
  const primary = 'h-12 rounded-[10px] bg-[hsl(206_100%_31%)] px-[22px] text-base font-semibold hover:bg-[hsl(216_100%_29%)]';
  const title = 'text-[26px] font-bold leading-[1.15] tracking-[-0.02em] text-ink outline-none sm:text-[30px]';
  const link = 'font-medium text-brand-700 underline';
  const alert = 'rounded-lg bg-critical-soft p-3 text-sm text-critical';
  const problem = (field: 'email' | 'password') => problems[field]
    ? <p id={`signup-${field}-error`} className={cn(alert, 'mt-1.5')}>{problems[field]}</p> : null;

  return (
    <div className="signup flex min-h-screen flex-col bg-card text-ink min-[900px]:flex-row">
      <main className="flex min-w-0 flex-1 flex-col gap-10 px-5 py-8 sm:px-8 sm:py-9">
        <p className="flex items-center gap-2.5 text-lg font-bold tracking-[-0.02em] text-brand-900 dark:text-ink">
          <SailMark variant="container" className="h-7 w-7 shrink-0" /><span>ReviewSail</span>
        </p>
        <div className="mx-auto w-full max-w-[420px] min-[900px]:my-auto">
          {sentTo ? <div className="space-y-5">
            <MailCheck className="h-10 w-10 text-brand-700" strokeWidth={1.6} aria-hidden="true" />
            <div>
              <h1 ref={heading} tabIndex={-1} className={title}>Check your email</h1>
              <p className="mt-2 text-base text-ink-muted">We sent a link to <strong className="font-semibold text-ink [overflow-wrap:anywhere]">{sentTo}</strong>. Open it to start setting up.</p>
            </div>
            {/* Supabase doesn't say when the address already has an account, and sends nothing. */}
            <p className="text-[15px] text-ink-muted">Nothing after a few minutes? Look in spam, then send it again. If you’ve signed up with this email before, sign in instead.</p>
            {error && <p role="alert" className={alert}>{error}</p>}
            {sentAgain && <p role="status" className="text-[15px] font-semibold text-positive">Sent again.</p>}
            <div className="flex flex-wrap gap-2">
              <Button type="button" loading={busy} onClick={() => { void sendAgain(); }} className={primary}>Send it again</Button>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => { setSentTo(''); setError(''); }} className="h-12 rounded-[10px] px-3.5 text-base font-semibold text-brand-700">Use another email</Button>
            </div>
          </div> : <form noValidate onSubmit={event => { void create(event); }} className="space-y-5" aria-busy={busy}>
            <div>
              <h1 className={title}>Create your account</h1>
              <p className="mt-2 text-base text-ink-muted">{TRIAL_DAYS} days free, then {PLAN_PRICE_MONTHLY}. No card needed.</p>
            </div>
            <div>
              <label htmlFor="signup-email" className={label}>Email</label>
              <input ref={emailInput} id="signup-email" name="email" type="email" autoComplete="email" disabled={busy} value={email}
                onChange={event => { setEmail(event.target.value); setProblems(now => ({ ...now, email: undefined })); }}
                aria-invalid={!!problems.email || undefined} aria-describedby={problems.email && 'signup-email-error'} className={input} />
              {problem('email')}
            </div>
            <div>
              <label htmlFor="signup-password" className={label}>Password</label>
              <input ref={passwordInput} id="signup-password" name="password" type="password" autoComplete="new-password" disabled={busy} value={password}
                onChange={event => { setPassword(event.target.value); setProblems(now => ({ ...now, password: undefined })); }}
                aria-invalid={!!problems.password || undefined} aria-describedby={problems.password ? 'signup-password-error' : 'signup-password-note'} className={input} />
              {problem('password') ?? <p id="signup-password-note" className="mt-1.5 text-sm text-ink-muted">At least 8 characters.</p>}
            </div>
            {error && <p role="alert" className={alert}>{error}</p>}
            <Button type="submit" loading={busy} className={cn(primary, 'w-full')}>Create account</Button>
            <p className="text-sm text-ink-muted">By creating an account you agree to the <a href="https://reviewsail.com/terms" target="_blank" rel="noopener noreferrer" className={link}>Terms</a> and <a href="https://reviewsail.com/privacy" target="_blank" rel="noopener noreferrer" className={link}>Privacy Policy</a>.</p>
          </form>}
          <div className="mt-8 space-y-3 border-t border-line pt-5 text-[15px]">
            <button type="button" onClick={onSignIn} className={cn(link, 'block pointer-coarse:min-h-11')}>Already have an account? Sign in</button>
            <Link to="/reset-password" className={cn(link, 'block w-fit pointer-coarse:py-3')}>Forgot your password?</Link>
          </div>
        </div>
      </main>
      <aside className="signup-side">
        <p className="signup-promise">Hear about problems while guests are still there</p>
        {/* A guest answers the check-in, and the host's phone shows it. */}
        <figure className="signup-scene" aria-label="Example of a guest asking for help">
          <div className="signup-talk">
            <div className="signup-says">
              <p className="signup-who">Your guest gets</p>
              {/* The check-in text's own words (process-reviews/textRules). */}
              <p>Hi Anna! How was your first night? Need anything? Ask your host.</p>
            </div>
            <div className="signup-says signup-guest">
              <p className="signup-who">Anna writes</p>
              <p>The heating won’t turn on.</p>
            </div>
          </div>
          <p className="signup-you">You get</p>
          <LockScreen place="ReviewSail" messages={[{ when: 'now', what: ALERT, detail: 'Lake House. Open the report to see what’s wrong.' }]} />
        </figure>
      </aside>
    </div>
  );
}
