import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams, useParams } from 'react-router-dom';
import { supabase } from '../integrations/supabase/client';
import { Star, CheckCircle2 } from 'lucide-react';
import { decodeShortId } from '../lib/shortLink';
import { cn } from '../lib/utils';
import { readDraft, writeDraft } from '../lib/noteDraft';
import { COULD_BE_BETTER, WENT_WELL, composeNote } from '../lib/quickChoices';
import { QuickChoices } from '../components/guest/QuickChoices';
import { propertyPhotoUrl } from '../lib/propertyPhoto';
import { PropertyHero } from '../components/guest/PropertyHero';
import { GoogleReviewCard } from '../components/guest/GoogleReviewCard';
import { StopMessagesLink } from '../components/guest/StopMessagesLink';
import { readFeedbackOutcome, safeReviewUrl, type FeedbackDraft } from '../lib/feedbackSubmission';
import { Button } from '../components/ui/Button';

type GateMode = 'request' | 'property';
type Sent = { star: number | null; name: string; email: string };
type GateContext = { location_id: string; location_name: string | null; google_place_url: string | null; recovery_email: string | null; photo_url?: string };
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
      const args = { p_mode: mode, p_target_id: targetId };
      const [{ data, error }, photo] = await Promise.all([
        supabase.rpc('get_guest_feedback_context_v2', args).maybeSingle(),
        // The photo is decoration: if it cannot be read, the page still works.
        supabase.rpc('get_guest_property_photo', args).maybeSingle(),
      ]);
      if (error) throw new Error('Unable to load feedback details.');
      if (!data) return null;
      const path = photo.error ? null : (photo.data as { photo_path?: string | null } | null)?.photo_path;
      return { ...(data as GateContext), photo_url: propertyPhotoUrl(path) };
    },
  });
  const location = demo ? { location_id: 'demo', location_name: 'The Grand Hotel', google_place_url: null, recovery_email: null } : context.data;

  return <main className="min-h-screen bg-canvas px-4 pb-10 pt-4 sm:pt-10">
    <div className="mx-auto w-full max-w-lg">
      {!valid && !demo ? <p role="alert" className="pt-6">This link is not valid.</p>
        : !demo && context.isPending ? <p role="status" className="pt-6">Loading feedback details…</p>
          : !location ? <div className="space-y-3 pt-6">
            <p role="alert">{context.isError ? 'Unable to load feedback details. Please try again.' : 'This feedback link is unavailable or expired.'}</p>
            <Button size="lg" onClick={() => void context.refetch()} disabled={context.isFetching}>Try loading again</Button>
          </div>
            : <GuestFeedbackJourney key={mode + ':' + targetId} mode={mode} targetId={targetId!} location={location} demo={demo} />}
      {mode === 'request' && valid && location && <StopMessagesLink requestId={targetId} />}
    </div>
  </main>;
}

function GuestFeedbackJourney({ mode, targetId, location, demo }: {
  mode: GateMode; targetId: string; location: GateContext; demo: boolean;
}) {
  const [sent, setSent] = useState<Sent | null>(null);
  const [followupSaved, setFollowupSaved] = useState(false);
  const googleUrl = safeReviewUrl(location.google_place_url);
  // A guest's own stay link asks about the stay first. The QR page in the house
  // has no guest to write to later, so it offers Google from the start.
  const offerGoogle = !!googleUrl && (mode === 'property' || !!sent);
  // A tap means no reminder next morning. Never delays opening Google.
  const recordTap = mode === 'request' && !demo
    ? () => { void Promise.resolve(supabase.rpc('record_google_tap', { p_request_id: targetId })).catch(() => undefined); }
    : undefined;
  const google = offerGoogle && <GoogleReviewCard url={googleUrl!} onOpen={recordTap} />;
  // A rough stay gets an apology and an offer of contact.
  const rough = sent?.star != null && sent.star <= 3;
  return <div className="space-y-4">
    {demo && <p className="rounded-lg bg-caution-soft p-3 text-sm">Preview mode — nothing is saved or delivered.</p>}
    <PropertyHero title="How was your stay?" name={location.location_name || 'Our Property'} photoUrl={location.photo_url} />

    {/* The same invitation for every rating: Google bans asking only happy
        guests. It opens in a new tab and never claims a review was posted. */}
    {!sent && google}

    {!sent ? <FeedbackForm mode={mode} targetId={targetId} demo={demo} primary={!offerGoogle} onSaved={setSent} />
      : <>
        <section role="status" className="space-y-2 rounded-2xl border border-line bg-card p-5 text-card-foreground sm:p-6">
          <p className="flex items-center gap-2 text-sm font-semibold text-positive">
            <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
            <span>{demo ? 'Preview complete' : 'Sent to your host'}</span>
          </p>
          {rough && <h2 className="text-balance text-xl font-semibold text-ink">Sorry about your stay</h2>}
          <p className="text-sm text-ink-muted">{demo ? 'No feedback was saved in preview mode.' : 'It’s in your host’s private inbox.'}</p>
        </section>
        {/* After a rough stay, the offer of a reply comes before Google. */}
        {!rough && google}
        {!followupSaved ? <FeedbackForm mode={mode} targetId={targetId} demo={demo} primary={rough || !offerGoogle} followup
            contact={rough} defaults={sent} onSaved={() => setFollowupSaved(true)} />
          : <p role="status" className="rounded-2xl border border-line bg-card p-5 text-card-foreground sm:p-6">
            {demo ? 'Follow-up preview complete; nothing saved.'
              : rough ? 'Your request is with your host. A reply is not guaranteed.'
                : 'Follow-up saved for the property to review. A response is not guaranteed.'}
          </p>}
        {rough && google}
      </>}
  </div>;
}

function FeedbackForm({ mode, targetId, demo, primary, followup = false, contact = false, defaults, onSaved }: {
  mode: GateMode; targetId: string; demo: boolean; primary: boolean; followup?: boolean;
  /** The follow-up asks to be contacted: an email is needed and a message is not. */
  contact?: boolean; defaults?: Sent; onSaved: (sent: Sent) => void;
}) {
  const prefix = followup ? 'followup' : 'feedback';
  const draftKey = `reviewsail:note:${mode}:${targetId}:${prefix}`;
  const [draft] = useState(() => readDraft(draftKey));
  const [star, setStar] = useState<number | null>(draft.star);
  const [text, setText] = useState(draft.text);
  const [name, setName] = useState(draft.name || defaults?.name || '');
  const [email, setEmail] = useState(draft.email || defaults?.email || '');
  const incomplete = !followup ? star === null : contact ? !email.trim() : !text.trim();
  const [good, setGood] = useState(draft.good);
  const [better, setBetter] = useState(draft.better);
  useEffect(() => writeDraft(draftKey, { star, text, name, email, good, better }), [draftKey, star, text, name, email, good, better]);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const attempt = useRef<{ id: string; draft: FeedbackDraft } | null>(null);
  const finish = () => { writeDraft(draftKey, null); onSaved({ star, name: name.trim(), email: email.trim() }); };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current || incomplete) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      if (demo) { finish(); return; }
      // An uncertain attempt freezes this exact payload and key until its
      // acknowledgement is recovered. No auto-retry or fresh key on timeout.
      const message = composeNote(good, better, text) || (contact ? 'Please contact me about my stay.' : '');
      attempt.current ??= { id: crypto.randomUUID(), draft: { star: followup ? null : star, text: message, name: name.trim(), email: email.trim() } };
      const current = attempt.current;
      // EGRESS-COST: low — one idempotent save, one small outcome; no global refresh.
      const { data, error: saveError } = await supabase.rpc('submit_guest_feedback_v2', {
        p_mode: mode, p_target_id: targetId, p_submission_id: current.id,
        p_star_rating: current.draft.star, p_feedback_text: current.draft.text || null,
        p_guest_name: current.draft.name || null, p_guest_email: current.draft.email || null,
      });
      const outcome = readFeedbackOutcome(saveError ? null : data, current.id);
      if (outcome.saved) { finish(); return; }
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

  return <section className="rounded-2xl border border-line bg-card text-card-foreground p-5 space-y-4 sm:p-6">
    <h2 className="text-balance text-lg font-semibold text-ink">
      {contact ? 'Want your host to reply?' : followup ? 'Anything else to add?' : 'A private note to your host'}
    </h2>
    <p className="text-sm text-ink-muted">
      {contact ? 'Leave your email and your host can get back to you. A reply is not guaranteed.'
        : followup ? 'Only your host sees it.'
          : 'Rate your stay, then tap what fits. Only your host sees it.'}
    </p>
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
      {!followup && star !== null && (() => {
        const enjoyed = <QuickChoices key="good" legend="What went well?" choices={WENT_WELL}
          picked={good} onChange={setGood} disabled={busy || uncertain} />;
        const improve = <QuickChoices key="better" legend="What could be better?" choices={COULD_BE_BETTER}
          picked={better} onChange={setBetter} disabled={busy || uncertain} />;
        // After a rough stay, ask about the problem first.
        return star <= 3 ? [improve, enjoyed] : [enjoyed, improve];
      })()}
      <div>
        <label htmlFor={prefix + '-text'} className="text-sm font-medium">{contact ? 'Anything to add? (optional)' : followup ? 'Follow-up message' : 'Your message (optional)'}</label>
        <textarea id={prefix + '-text'} rows={4} maxLength={followup ? 4000 : 3700} required={followup && !contact} readOnly={busy || uncertain}
          value={text} onChange={event => setText(event.target.value)}
          className="mt-1 w-full rounded-lg border border-line bg-background p-3 text-sm" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label htmlFor={prefix + '-name'} className="text-sm font-medium">Your name (optional)</label>
          <input id={prefix + '-name'} maxLength={200} readOnly={busy || uncertain} value={name} onChange={event => setName(event.target.value)}
            className="mt-1 min-h-11 w-full rounded-lg border border-line bg-background px-3 text-sm" /></div>
        <div><label htmlFor={prefix + '-email'} className="text-sm font-medium">{contact ? 'Your email' : 'Email (optional)'}</label>
          <input id={prefix + '-email'} type="email" required={contact} maxLength={320} readOnly={busy || uncertain} value={email} onChange={event => setEmail(event.target.value)}
            className="mt-1 min-h-11 w-full rounded-lg border border-line bg-background px-3 text-sm" /></div>
      </div>
      {error && <p role="alert" className="rounded-lg bg-critical-soft p-3 text-sm text-critical">{error}</p>}
      {uncertain && <p className="text-sm text-ink-muted">Your text is kept here unchanged while we check the original submission. Keep this tab open.</p>}
      <button type="submit" disabled={busy || incomplete}
        className={cn('min-h-12 w-full rounded-xl px-4 py-3 font-semibold disabled:opacity-50',
          primary ? 'guest-cta' : 'border-2 border-brand-600 text-brand-700')}>
        {busy ? 'Saving…' : uncertain ? 'Retry same submission' : contact ? 'Ask my host to contact me' : followup ? 'Send follow-up' : 'Send to my host'}
      </button>
    </form>
  </section>;
}
