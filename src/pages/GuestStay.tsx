import { useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { CheckCircle2 } from 'lucide-react';
import { supabase } from '../integrations/supabase/client';
import { GUEST_LINK_CODE, guestStayIssues, type GuestStayForm, type GuestStayIssues } from '../lib/guestLink';
import { Button } from '../components/ui/Button';

/**
 * The guest details link (/stay/:code). A host pastes it into a direct-booking
 * confirmation; the guest adds their own stay, and ReviewSail messages them
 * like any other booking. The code is the property's secret, so this page
 * shows nothing about the property beyond its name.
 */
const EMPTY: GuestStayForm = { firstName: '', lastName: '', email: '', phone: '', checkin: '', checkout: '' };
const localToday = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};
const OUTCOME_ERRORS: Record<string, string> = {
  busy: 'This link has had too many sign-ups today. Try again tomorrow, or contact your host.',
  not_found: 'This link isn’t working any more. Ask your host for a new one.',
};
const FAILED = 'Your details weren’t sent. Check them and try again.';
const inputClass = 'mt-1 block min-h-11 w-full rounded-lg border border-line bg-canvas px-3 py-2 text-base text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600';

export default function GuestStay() {
  const { code = '' } = useParams();
  const valid = GUEST_LINK_CODE.test(code);
  const context = useQuery({
    queryKey: ['guest-link', code],
    enabled: valid,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_guest_link_context', { p_code: code }).maybeSingle();
      if (error) throw error;
      return data as { location_name: string } | null;
    },
  });
  const name = context.data?.location_name;
  return (
    <main className="min-h-screen bg-canvas px-4 pb-10 pt-4 sm:pt-10">
      <div className="mx-auto max-w-md">
        <section className="space-y-5 rounded-2xl border border-line bg-card p-4 shadow-sm sm:p-8">
          {name ? <StayForm code={code} name={name} />
            : valid && context.isPending ? <p role="status">Loading…</p>
            : valid && context.isError ? (
              <p role="status"><button className="text-brand-700 underline" onClick={() => void context.refetch()}>Couldn’t load this page. Try again</button></p>
            ) : (
              <div role="status">
                <h1 className="text-xl font-semibold">This link isn’t working</h1>
                <p className="mt-2 text-sm text-ink-muted">Ask your host for a new one.</p>
              </div>
            )}
        </section>
      </div>
    </main>
  );
}

function StayForm({ code, name }: { code: string; name: string }) {
  const [form, setForm] = useState<GuestStayForm>(EMPTY);
  const [issues, setIssues] = useState<GuestStayIssues>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [doneFor, setDoneFor] = useState('');
  const sending = useRef(false);

  const set = (key: keyof GuestStayForm) => (event: { target: { value: string } }) =>
    setForm(current => ({ ...current, [key]: event.target.value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending.current) return;
    const found = guestStayIssues(form, localToday());
    setIssues(found);
    setError('');
    if (Object.keys(found).length) return;
    sending.current = true;
    setBusy(true);
    try {
      const { data, error: rpcError } = await supabase.rpc('add_stay_from_guest_link', {
        p_code: code,
        p_first_name: form.firstName.trim(),
        p_last_name: form.lastName.trim(),
        p_email: form.email.trim(),
        p_phone: form.phone.trim(),
        p_checkin: form.checkin,
        p_checkout: form.checkout,
      });
      const status = rpcError ? 'error' : (data as { status?: string } | null)?.status;
      if (status === 'added') setDoneFor(form.firstName.trim());
      else setError(OUTCOME_ERRORS[status ?? ''] ?? FAILED);
    } catch {
      setError(FAILED);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  if (doneFor) {
    return (
      <div role="status">
        <CheckCircle2 className="mb-3 text-positive" />
        <h1 className="text-xl font-semibold">Thanks, {doneFor}. You’re all set.</h1>
        <p className="mt-2 text-sm text-ink-muted">Enjoy your stay at {name}.</p>
      </div>
    );
  }

  const field = (key: keyof GuestStayForm, label: string, props: Record<string, string> = {}) => (
    <div>
      <label htmlFor={`stay-${key}`} className="block text-sm font-medium">{label}</label>
      <input id={`stay-${key}`} value={form[key]} onChange={set(key)} disabled={busy}
        aria-invalid={issues[key] ? true : undefined} aria-describedby={issues[key] ? `stay-${key}-issue` : undefined}
        className={inputClass} {...props} />
      {issues[key] && <p id={`stay-${key}-issue`} className="mt-1 text-sm text-critical">{issues[key]}</p>}
    </div>
  );

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Your stay at {name}</h1>
        <p className="mt-2 text-sm text-ink-muted">{name} will send you a short message during or after your stay. You can stop them any time.</p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {field('firstName', 'First name', { autoComplete: 'given-name', maxLength: '100' })}
        {field('lastName', 'Last name', { autoComplete: 'family-name', maxLength: '100' })}
      </div>
      {field('email', 'Email', { type: 'email', autoComplete: 'email', inputMode: 'email', maxLength: '320' })}
      {field('phone', 'Phone (optional)', { type: 'tel', autoComplete: 'tel', maxLength: '30' })}
      <div className="grid grid-cols-2 gap-3">
        {field('checkin', 'Check-in', { type: 'date' })}
        {field('checkout', 'Check-out', { type: 'date' })}
      </div>
      {error && <p role="alert" className="text-sm text-critical">{error}</p>}
      <Button size="lg" block type="submit" disabled={busy}>Send my details</Button>
    </form>
  );
}
