import { useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams, useParams } from 'react-router-dom';
import { supabase } from '../integrations/supabase/client';
import { Star, CheckCircle2, MapPin } from 'lucide-react';
import { decodeShortId } from '../lib/shortLink';
import { cn } from '../lib/utils';
import { readFeedbackOutcome, safeReviewUrl, type FeedbackDraft } from '../lib/feedbackSubmission';

type GateMode = 'request' | 'property';
type GateContext = { location_id: string; location_name: string | null; google_place_url: string | null; recovery_email: string | null };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function FeedbackGate({ mode = 'request' }: { mode?: GateMode }) {
  const [searchParams] = useSearchParams();
  const { code } = useParams<{ code?: string }>();
  const targetId = mode === 'property' ? (code ? decodeShortId(code) : null)
    : searchParams.get('request_id') ?? (code ? decodeShortId(code) : null);
  const demo = targetId === 'demo';
  const valid = !!targetId && UUID.test(targetId);
  const context = useQuery({
    queryKey: ['guestFeedbackContext', mode, targetId],
    enabled: valid && !demo,
    queryFn: async (): Promise<GateContext | null> => {
      // EGRESS-COST: low — one public metadata row, no guest data or polling.
      const { data, error } = await supabase.rpc('get_guest_feedback_context_v2', {
        p_mode: mode, p_target_id: targetId,
      }).maybeSingle();
      if (error) throw new Error('Unable to load feedback details.');
      return data as GateContext | null;
    },
  });
  const location = demo ? { location_id: 'demo', location_name: 'The Grand Hotel', google_place_url: null, recovery_email: null } : context.data;

  return <main className="min-h-screen bg-canvas pb-10 sm:px-4 sm:py-10">
    <div className="mx-auto w-full max-w-lg">
      {!valid && !demo ? <p role="alert" className="px-4 pt-10">This link is not valid.</p>
        : !demo && context.isPending ? <p role="status" className="px-4 pt-10">Loading feedback details…</p>
          : !location ? <div className="space-y-3 px-4 pt-10">
            <p role="alert">{context.isError ? 'Unable to load feedback details. Please try again.' : 'This feedback link is unavailable or expired.'}</p>
            <button onClick={() => void context.refetch()} disabled={context.isFetching} className="btn-primary">Try loading again</button>
          </div>
            : <GuestFeedbackJourney key={mode + ':' + targetId} mode={mode} targetId={targetId!} location={location} demo={demo} />}
    </div>
  </main>;
}

function GuestFeedbackJourney({ mode, targetId, location, demo }: {
  mode: GateMode; targetId: string; location: GateContext; demo: boolean;
}) {
  const [saved, setSaved] = useState(false);
  const [followupSaved, setFollowupSaved] = useState(false);
  const googleUrl = safeReviewUrl(location.google_place_url);
  return <>
    {demo && <p className="m-4 rounded-lg bg-caution-soft p-3 text-sm sm:mx-0 sm:mt-0">Preview mode — nothing is saved or delivered.</p>}
    <header className="guest-hero px-6 pb-16 pt-8 text-white sm:rounded-3xl">
      <LoftHouse />
      <h1 className="mt-5 text-3xl font-semibold tracking-tight">How was your stay?</h1>
      <p className="mt-1 break-words text-lg text-white/85">{location.location_name || 'Our Property'}</p>
    </header>

    <div className="relative -mt-9 space-y-4 px-4">
    {/* Identical invitation before rating, during errors and after every rating.
        It never navigates the saving tab or claims that a review was posted. */}
    {googleUrl && <section className="space-y-3 rounded-2xl border border-line bg-card p-6 text-card-foreground shadow-xl">
      <h2 className="text-balance text-xl font-semibold text-ink">Share your stay on Google Maps</h2>
      <p className="text-ink-muted">A few honest words help the next guest decide.</p>
      <a href={googleUrl} target="_blank" rel="noopener noreferrer"
        className="guest-cta flex min-h-14 w-full items-center justify-center gap-2 rounded-xl px-5 text-base font-semibold">
        <MapPin size={20} aria-hidden="true" /> Review us on Google Maps
      </a>
      <p className="text-balance text-center text-xs text-ink-muted">Opens in a new tab. Anything you type below stays here.</p>
    </section>}

    {!saved ? <FeedbackForm mode={mode} targetId={targetId} demo={demo} primary={!googleUrl} onSaved={() => setSaved(true)} />
      : <>
        <section role="status" className="rounded-xl border border-line bg-card text-card-foreground p-6 space-y-2">
          <CheckCircle2 className="h-7 w-7 text-positive" aria-hidden="true" />
          <h2 className="text-xl font-semibold">{demo ? 'Preview complete' : 'Feedback saved'}</h2>
          <p className="text-sm text-ink-muted">{demo ? 'No feedback was saved in preview mode.' : 'Your feedback is saved for the property to review. This does not post a Google review.'}</p>
        </section>
        {!followupSaved ? <FeedbackForm mode={mode} targetId={targetId} demo={demo} primary={!googleUrl} followup onSaved={() => setFollowupSaved(true)} />
          : <p role="status" className="rounded-xl border border-line bg-card text-card-foreground p-5">{demo ? 'Follow-up preview complete; nothing saved.' : 'Follow-up saved for the property to review. A response is not guaranteed.'}</p>}
      </>}
    </div>
  </>;
}

/** The loft window left lit: the page's one picture. */
function LoftHouse() {
  return <svg viewBox="0 0 120 84" className="h-[84px] w-[120px]" fill="none" aria-hidden="true">
    <path d="M6 44 60 6l54 38M18 36v44h84V36" stroke="white" strokeOpacity="0.55" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    <rect x="48" y="28" width="24" height="22" rx="3" className="fill-star" />
    <path d="M60 28v22M48 39h24" stroke="#0b3474" strokeWidth="2" />
    <path d="M50 80V62h20v18" stroke="white" strokeOpacity="0.55" strokeWidth="3" strokeLinejoin="round" />
  </svg>;
}

function FeedbackForm({ mode, targetId, demo, primary, followup = false, onSaved }: {
  mode: GateMode; targetId: string; demo: boolean; primary: boolean; followup?: boolean; onSaved: () => void;
}) {
  const [star, setStar] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const attempt = useRef<{ id: string; draft: FeedbackDraft } | null>(null);
  const prefix = followup ? 'followup' : 'feedback';

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current || (!followup && star === null) || (followup && !text.trim())) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      if (demo) { onSaved(); return; }
      // An uncertain attempt freezes this exact payload and key until its
      // acknowledgement is recovered. No auto-retry or fresh key on timeout.
      attempt.current ??= { id: crypto.randomUUID(), draft: { star: followup ? null : star, text: text.trim(), name: name.trim(), email: email.trim() } };
      const current = attempt.current;
      // EGRESS-COST: low — one idempotent save, one small outcome; no global refresh.
      const { data, error: saveError } = await supabase.rpc('submit_guest_feedback_v2', {
        p_mode: mode, p_target_id: targetId, p_submission_id: current.id,
        p_star_rating: current.draft.star, p_feedback_text: current.draft.text || null,
        p_guest_name: current.draft.name || null, p_guest_email: current.draft.email || null,
      });
      const outcome = readFeedbackOutcome(saveError ? null : data, current.id);
      if (outcome.saved) { onSaved(); return; }
      setUncertain(outcome.uncertain);
      setError(outcome.error || 'Could not save feedback.');
      if (!outcome.uncertain) attempt.current = null;
    } catch {
      setUncertain(true);
      setError(readFeedbackOutcome(null, attempt.current?.id || '').error!);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <section className="rounded-xl border border-line bg-card text-card-foreground p-5 sm:p-6 space-y-4">
    <h2 className="text-lg font-semibold text-ink">{followup ? 'Add a private follow-up (optional)' : 'Tell your host privately'}</h2>
    <p className="text-sm text-ink-muted">A thank-you or something to fix. It is saved for the property, not published on Google.</p>
    <form onSubmit={submit} className="space-y-4" aria-busy={busy}>
      {!followup && <fieldset disabled={busy || uncertain} className="space-y-2">
        <legend className="text-sm font-medium">Your rating</legend>
        <div className="flex max-w-xs justify-between" role="group" aria-label="Choose a rating">
          {[1, 2, 3, 4, 5].map(value => <button key={value} type="button" aria-label={'Rate ' + value + ' star' + (value === 1 ? '' : 's')}
            aria-pressed={star === value} onClick={() => setStar(value)}
            className="min-h-12 min-w-12 rounded-lg p-1.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600">
            <Star aria-hidden="true" className={cn('h-9 w-9', value <= (star ?? 0) ? 'fill-star text-star' : 'text-ink-muted')} />
          </button>)}
        </div>
      </fieldset>}
      <div>
        <label htmlFor={prefix + '-text'} className="text-sm font-medium">{followup ? 'Follow-up message' : 'Your message (optional)'}</label>
        <textarea id={prefix + '-text'} rows={4} maxLength={4000} required={followup} readOnly={busy || uncertain}
          value={text} onChange={event => setText(event.target.value)}
          className="mt-1 w-full rounded-lg border border-line bg-background p-3 text-sm" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label htmlFor={prefix + '-name'} className="text-sm font-medium">Your name (optional)</label>
          <input id={prefix + '-name'} maxLength={200} readOnly={busy || uncertain} value={name} onChange={event => setName(event.target.value)}
            className="mt-1 min-h-11 w-full rounded-lg border border-line bg-background px-3 text-sm" /></div>
        <div><label htmlFor={prefix + '-email'} className="text-sm font-medium">Email (optional)</label>
          <input id={prefix + '-email'} type="email" maxLength={320} readOnly={busy || uncertain} value={email} onChange={event => setEmail(event.target.value)}
            className="mt-1 min-h-11 w-full rounded-lg border border-line bg-background px-3 text-sm" /></div>
      </div>
      {error && <p role="alert" className="rounded-lg bg-critical-soft p-3 text-sm text-critical">{error}</p>}
      {uncertain && <p className="text-sm text-ink-muted">Your text is kept here unchanged while we check the original submission. Keep this tab open.</p>}
      <button type="submit" disabled={busy || (!followup && star === null) || (followup && !text.trim())}
        className={cn('min-h-12 w-full rounded-xl px-4 py-3 font-semibold disabled:opacity-50',
          primary ? 'guest-cta' : 'border-2 border-brand-600 text-brand-700')}>
        {busy ? 'Saving…' : uncertain ? 'Retry same submission' : followup ? 'Save follow-up' : 'Save private feedback'}
      </button>
    </form>
  </section>;
}
