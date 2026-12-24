import { useRef, useState } from 'react';
import { Check, ClipboardPaste, Copy, ExternalLink, Home, Sparkles, Star, Undo2 } from 'lucide-react';
import { supabase } from '../integrations/supabase/client';
import { useReviewSail, type Location } from '../context/ReviewSailContext';
import { takesSite } from '../lib/bookingSites';
import { googleMapsSearch } from '../lib/mapListings';
import { hasPlan } from '../lib/plan';
import { cn } from '../lib/utils';
import { PageHeader } from '../components/ui/PageHeader';
import { Button } from '../components/ui/Button';

type Tone = 'warm' | 'professional' | 'short';
const TONES: { value: Tone; label: string }[] = [
  { value: 'short', label: 'Shorter' },
  { value: 'professional', label: 'More formal' },
  { value: 'warm', label: 'Warmer' },
];

const MAX_REVIEW = 4000;
const ONLY_A_LINK = /^https?:\/\/\S+$/i;
const NOT_ON = 'Reply drafts are not switched on yet. Try again later.';
const NOT_WRITTEN = 'The reply could not be written. Check your connection and try again.';

/** Grows with its text where the browser can; elsewhere `rows` sets the height. */
const FIELD = 'w-full resize-y text-[15px] leading-relaxed text-ink [field-sizing:content] focus:border-brand-500 focus:ring-brand-500';

/** The function answers errors as { error, code }; supabase-js keeps that body in error.context. */
async function problemText(error: any): Promise<string> {
  try {
    const body = await error?.context?.clone?.().json();
    if (body?.code === 'not_configured') return NOT_ON;
    if (typeof body?.error === 'string' && body.error) return body.error;
  } catch { /* not JSON */ }
  return NOT_WRITTEN;
}

/** A reply, and what it was written for: another review or property needs another reply. */
type Reply = { text: string; tone: Tone; review: string; locationId: string };

/**
 * Where this property's reviews are: to copy one, and to post the reply. The
 * Google search shows the listing to any host, also one who doesn't manage it.
 */
function OpenReviews({ property, className }: { property: Location; className?: string }) {
  const sites = [
    { name: 'Google', href: googleMapsSearch(property.name) },
    ...(takesSite(property.bookingSites, 'booking_com') ? [{ name: 'Booking.com', href: 'https://admin.booking.com/' }] : []),
    ...(takesSite(property.bookingSites, 'airbnb') ? [{ name: 'Airbnb', href: 'https://www.airbnb.com/progress/reviews' }] : []),
  ];
  return (
    <ul aria-label="Open your reviews" className={cn('flex flex-wrap gap-x-5', className)}>
      {sites.map(({ name, href }) => (
        <li key={name}>
          <a href={href} target="_blank" rel="noopener noreferrer"
            className="inline-flex min-h-9 items-center gap-1.5 text-[15px] font-semibold text-brand-700 hover:underline pointer-coarse:min-h-11">
            {name}<ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </a>
        </li>
      ))}
    </ul>
  );
}

const CARD = 'rounded-2xl border border-line bg-card shadow-sm';

function PropertyPicture({ url }: { url?: string }) {
  const [failed, setFailed] = useState('');
  return url && url !== failed
    ? <img src={url} alt="" onError={() => setFailed(url)} className="h-9 w-9 shrink-0 rounded-full object-cover" />
    : <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-600 text-white" aria-hidden="true"><Home className="h-4 w-4" /></span>;
}

/** A review with its reply under it, the way guests see them. */
function Example({ name, photoUrl }: { name: string; photoUrl?: string }) {
  return (
    <figure aria-labelledby="example-label" className="mx-auto w-full max-w-xl">
      <figcaption id="example-label" className="mb-3 text-sm font-medium text-ink-muted">Example</figcaption>
      <div className={`${CARD} mr-4 flex gap-3 p-4 sm:mr-10 sm:p-5`}>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#f3d9c4] text-sm font-semibold text-[#7a3b12]" aria-hidden="true">A</span>
        <div className="min-w-0 text-[15px] leading-relaxed">
          <p className="font-semibold leading-tight text-ink">Anna</p>
          <span className="mt-1 flex" role="img" aria-label="5 stars">
            {[1, 2, 3, 4, 5].map(star => <Star key={star} aria-hidden="true" className="h-4 w-4 fill-star text-star" />)}
          </span>
          <p className="mt-1.5 text-ink">Beautiful place, and so quiet. We loved the sauna!</p>
        </div>
      </div>
      <div className={`${CARD} relative ml-4 mt-6 flex gap-3 p-4 before:absolute before:-top-6 before:left-8 before:h-6 before:w-0.5 before:bg-brand-200 sm:ml-10 sm:p-5`}>
        <PropertyPicture url={photoUrl} />
        <div className="min-w-0 text-[15px] leading-relaxed text-ink">
          <p className="font-semibold leading-tight">{name}</p>
          <p className="mt-1.5">Thank you, Anna! We’re so glad you enjoyed the quiet, and that the sauna was a favourite. You’re always welcome back.</p>
        </div>
      </div>
    </figure>
  );
}

function Writing() {
  return (
    <div role="status" className={`${CARD} p-4 sm:p-5`}>
      <p className="flex items-center gap-2 text-base font-semibold text-ink">
        <Sparkles className="h-4 w-4 text-brand-600 motion-safe:animate-pulse" aria-hidden="true" />Writing your reply…
      </p>
      <div aria-hidden="true" className="mt-5 space-y-3.5 pb-2 motion-safe:animate-pulse">
        {['w-full', 'w-11/12', 'w-full', 'w-3/5'].map((width, line) => <div key={line} className={`h-3 rounded-full bg-line ${width}`} />)}
      </div>
    </div>
  );
}

export default function ReviewReply() {
  const { activeLocationId, locations, subscriptionStatus, loading } = useReviewSail();
  // The server decides; this only saves the host from trying. The plan bar above has the button.
  const needsPlan = !loading && !hasPlan(subscriptionStatus);
  const property = locations.find(location => location.id === activeLocationId);

  const [review, setReview] = useState('');
  const [reply, setReply] = useState<Reply | null>(null);
  const [previous, setPrevious] = useState<Reply | null>(null);
  const [writing, setWriting] = useState(false);
  const [problem, setProblem] = useState('');
  const [copied, setCopied] = useState(false);

  const box = useRef<HTMLTextAreaElement>(null);
  const replyPanel = useRef<HTMLElement>(null);
  /** Set between a paste and the change it causes. */
  const pasted = useRef(false);
  /** Only the newest request may put its answer on the page. */
  const latest = useRef(0);

  const isFor = (candidate: Reply | null, text: string) =>
    candidate !== null && candidate.review === text.trim() && candidate.locationId === activeLocationId;
  const current = isFor(reply, review);
  const started = writing || reply !== null;

  const write = async (text: string, tone: Tone = 'warm') => {
    const words = text.trim();
    if (!words || !activeLocationId || needsPlan) return;
    setCopied(false);
    if (ONLY_A_LINK.test(words)) {
      setProblem('That’s a link. Copy the words of the review instead.');
      return;
    }
    const request = ++latest.current;
    const replaced = isFor(reply, text) ? reply : null;
    // A reply to another review must not stay beside this one.
    if (!replaced) { setReply(null); setPrevious(null); }
    setProblem('');
    setWriting(true);
    let draft = '';
    let trouble = '';
    try {
      const { data, error } = await supabase.functions.invoke('generate-review-reply', {
        body: { locationId: activeLocationId, reviewText: words, tone },
      });
      if (error) trouble = await problemText(error);
      else if (data?.draft) draft = data.draft;
      else trouble = 'The reply could not be written. Try again.';
    } catch {
      trouble = NOT_WRITTEN;
    }
    if (request !== latest.current) return;
    setWriting(false);
    setProblem(trouble);
    if (!draft) return;
    setPrevious(replaced);
    setReply({ text: draft, tone, review: words, locationId: activeLocationId });
    // On a narrow screen the reply is below the review.
    if (!replaced && !window.matchMedia?.('(min-width: 1024px)').matches) requestAnimationFrame(() => replyPanel.current?.scrollIntoView?.({ block: 'nearest' }));
  };

  const pasteReview = async () => {
    setProblem('');
    let text: string;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      setProblem('Your browser didn’t allow that. Paste the review into the box instead.');
      box.current?.focus();
      return;
    }
    if (!text.trim()) {
      setProblem('Copy the review first, then press this again.');
      return;
    }
    const words = text.trim().slice(0, MAX_REVIEW);
    setReview(words);
    void write(words);
  };

  const copy = async () => {
    if (!reply) return;
    try {
      await navigator.clipboard.writeText(reply.text);
      setCopied(true);
      setProblem('');
    } catch {
      setProblem('Copying did not work here. Select the reply and copy it by hand.');
    }
  };

  const nextReview = () => {
    latest.current += 1;
    setReview(''); setReply(null); setPrevious(null); setWriting(false); setProblem(''); setCopied(false);
    box.current?.focus();
  };

  const alert = problem && <p role="alert" className="rounded-lg bg-critical-soft p-3 text-sm text-critical">{problem}</p>;

  return (
    <div className="space-y-6">
      <PageHeader title="Review replies" description="Paste a review from Google, Booking.com or Airbnb. The reply is written for you, and you decide what gets posted." />

      <div className="overflow-hidden rounded-2xl border border-line bg-card lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <section aria-label="The review" className="space-y-4 p-5 sm:p-7">
          <div>
            <label htmlFor="review-text" className="block text-xl font-semibold tracking-tight text-ink">The guest’s review</label>
            <textarea id="review-text" ref={box} rows={6} value={review} disabled={needsPlan} maxLength={MAX_REVIEW} aria-describedby={started ? undefined : 'review-hint'}
              onPaste={event => {
                const { value, selectionStart, selectionEnd } = event.currentTarget;
                // Text added to the middle of a review is not a new review.
                pasted.current = !value.trim() || (selectionStart === 0 && selectionEnd === value.length);
                setTimeout(() => { pasted.current = false; });
              }}
              onChange={event => {
                setReview(event.target.value);
                setProblem('');
                if (pasted.current) { pasted.current = false; void write(event.target.value); }
              }}
              placeholder="Paste the review here…"
              className={cn(FIELD, 'mt-4 max-h-96 rounded-xl border border-line px-4 py-3', started ? 'min-h-20 bg-canvas' : 'min-h-36 bg-card')} />
            {!started && <p id="review-hint" className="mt-1.5 text-sm text-ink-muted">You get the reply in the same language as the review.</p>}
          </div>
          {!reply && alert}
          {needsPlan ? (
            <p className="text-sm font-medium text-ink">Review replies come with your plan.</p>
          ) : !review.trim() ? (
            <Button size="lg" icon={ClipboardPaste} type="button" className="max-sm:w-full" onClick={() => void pasteReview()} disabled={!activeLocationId}>Paste the review</Button>
          ) : !writing && !current ? (
            <Button size="lg" icon={Sparkles} type="button" className="max-sm:w-full" onClick={() => void write(review)} disabled={!activeLocationId}>Write a reply</Button>
          ) : null}
          {!needsPlan && !review.trim() && !reply && property && (
            <div className="border-t border-line pt-4">
              <p className="text-sm text-ink-muted">Need to copy one first? Open your reviews on:</p>
              <OpenReviews property={property} className="mt-1" />
            </div>
          )}
        </section>

        <section ref={replyPanel} aria-label="The reply" className="flex scroll-my-4 flex-col justify-center border-t border-line bg-[#e8f1fa] p-5 dark:bg-[#0f2039] sm:p-7 lg:border-l lg:border-t-0">
          {reply ? (
            <div className="my-auto space-y-4">
              <div className={`${CARD} overflow-hidden focus-within:border-brand-500`}>
                <div className="flex items-center gap-3 px-4 pt-4 sm:px-5">
                  <PropertyPicture url={property?.photoUrl} />
                  <div className="min-w-0">
                    <label htmlFor="reply-text" className="block text-base font-semibold leading-tight text-ink">Your reply</label>
                    <p id="reply-hint" className="mt-0.5 text-sm leading-snug text-ink-muted">Change anything you like. Nothing is posted until you post it.</p>
                  </div>
                </div>
                <textarea id="reply-text" rows={7} value={reply.text} readOnly={writing} aria-describedby="reply-hint"
                  onChange={event => { setReply({ ...reply, text: event.target.value }); setCopied(false); }}
                  className={cn(FIELD, 'block min-h-40 border-0 bg-transparent px-4 py-4 outline-none transition-opacity focus:ring-0 focus-visible:ring-0 focus-visible:ring-offset-0 sm:px-5', writing && 'opacity-50')} />
                {current && (
                  <div role="group" aria-label="Change the reply" className="flex flex-wrap gap-2 border-t border-line p-3 sm:px-5">
                    {TONES.filter(tone => tone.value !== reply.tone).map(tone => (
                      <Button key={tone.value} variant="secondary" size="sm" type="button" disabled={writing} onClick={() => void write(review, tone.value)}>{tone.label}</Button>
                    ))}
                    <Button variant="secondary" size="sm" type="button" disabled={writing} onClick={() => void write(review, reply.tone)}>Try another</Button>
                    {previous && (
                      <Button variant="ghost" size="sm" icon={Undo2} type="button" disabled={writing}
                        onClick={() => { setReply(previous); setPrevious(reply); setCopied(false); setProblem(''); }}>Undo</Button>
                    )}
                  </div>
                )}
              </div>
              {alert}
              <div className="flex flex-wrap gap-3">
                <Button size="lg" icon={copied ? Check : Copy} type="button" className="max-sm:w-full" onClick={() => void copy()} disabled={writing || !reply.text.trim()}>Copy reply</Button>
                <Button variant="secondary" size="lg" type="button" className="max-sm:w-full" onClick={nextReview}>Next review</Button>
              </div>
              <div>
                <p role="status" className={cn('text-[15px] empty:hidden', copied ? 'font-medium text-ink' : 'text-ink-muted')}>{writing ? 'Writing another one…' : copied ? 'Copied. Now paste it under the review.' : ''}</p>
                {copied && !writing && property && <OpenReviews property={property} />}
              </div>
            </div>
          ) : writing ? <Writing /> : <Example name={property?.name ?? 'Your property'} photoUrl={property?.photoUrl} />}
        </section>
      </div>
    </div>
  );
}
