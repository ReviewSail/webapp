import { useRef, useState } from 'react';
import { Check, ClipboardPaste, Copy, Sparkles, Star, Undo2 } from 'lucide-react';
import { supabase } from '../integrations/supabase/client';
import { useReviewSail } from '../context/ReviewSailContext';
import { hasPlan } from '../lib/plan';
import { PageHeader } from '../components/ui/PageHeader';
import { Button } from '../components/ui/Button';

type Tone = 'warm' | 'professional' | 'short';
const TONES: { value: Tone; label: string }[] = [
  { value: 'short', label: 'Make it shorter' },
  { value: 'professional', label: 'Make it more formal' },
  { value: 'warm', label: 'Make it warmer' },
];

const MAX_REVIEW = 4000;
const ONLY_A_LINK = /^https?:\/\/\S+$/i;
const NOT_ON = 'Reply drafts are not switched on yet. Try again later.';
const NOT_WRITTEN = 'The reply could not be written. Check your connection and try again.';

/** Grows with its text where the browser can; elsewhere `rows` sets the height. */
const FIELD = 'mt-3 w-full resize-y rounded-lg border border-line bg-card px-3 py-2.5 text-sm leading-relaxed [field-sizing:content] focus:border-brand-500 focus:ring-brand-500';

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

function Example({ property }: { property: string }) {
  return (
    <figure aria-labelledby="example-label">
      <figcaption id="example-label" className="text-sm font-medium text-ink-muted">Example</figcaption>
      <div className="mt-3 text-sm leading-relaxed">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-ink">Anna</span>
          <span className="flex" role="img" aria-label="5 stars">
            {[1, 2, 3, 4, 5].map(star => <Star key={star} aria-hidden="true" className="h-3.5 w-3.5 fill-star text-star" />)}
          </span>
        </div>
        <p className="mt-1 text-ink-muted">Beautiful place, and so quiet. We loved the sauna!</p>
        <div className="mt-4 rounded-xl bg-brand-50 p-4 text-ink">
          <p>Thank you, Anna! We’re so glad you enjoyed the quiet, and that the sauna was a favourite. You’re always welcome back.</p>
          <p className="mt-2">Warm regards,<br />{property}</p>
        </div>
      </div>
    </figure>
  );
}

function Writing() {
  return (
    <div role="status">
      <p className="flex items-center gap-2 text-sm font-medium text-ink">
        <Sparkles className="h-4 w-4 text-brand-600 motion-safe:animate-pulse" aria-hidden="true" />Writing your reply…
      </p>
      <div aria-hidden="true" className="mt-4 space-y-3 motion-safe:animate-pulse">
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

      <div className="grid gap-4 lg:grid-cols-2">
        <section aria-label="The review" className="space-y-4 rounded-xl border border-line bg-card p-5 sm:p-6">
          <div>
            <label htmlFor="review-text" className="block text-base font-semibold tracking-[-0.01em] text-ink">The guest’s review</label>
            <textarea id="review-text" ref={box} rows={8} value={review} disabled={needsPlan} maxLength={MAX_REVIEW} aria-describedby="review-hint"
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
              className={`${FIELD} max-h-96 min-h-32 lg:min-h-52`} />
            <p id="review-hint" className="mt-1 text-xs text-ink-muted">You get the reply in the same language as the review.</p>
          </div>
          {!reply && alert}
          {needsPlan ? (
            <p className="text-sm font-medium text-ink">Review replies come with your plan.</p>
          ) : !review.trim() ? (
            <Button size="lg" icon={ClipboardPaste} type="button" className="max-sm:w-full" onClick={() => void pasteReview()} disabled={!activeLocationId}>Paste the review</Button>
          ) : !writing && !current ? (
            <Button size="lg" icon={Sparkles} type="button" className="max-sm:w-full" onClick={() => void write(review)} disabled={!activeLocationId}>Write a reply</Button>
          ) : reply && (
            <Button variant="secondary" size="lg" type="button" className="max-sm:w-full" onClick={nextReview}>Next review</Button>
          )}
        </section>

        <section ref={replyPanel} aria-label="The reply" className="scroll-my-4 rounded-xl border border-line bg-card p-5 sm:p-6">
          {reply ? (
            <div className="space-y-4">
              <div>
                <label htmlFor="reply-text" className="block text-base font-semibold tracking-[-0.01em] text-ink">Your reply</label>
                <textarea id="reply-text" rows={8} value={reply.text} readOnly={writing} aria-describedby="reply-hint"
                  onChange={event => { setReply({ ...reply, text: event.target.value }); setCopied(false); }}
                  className={`${FIELD} min-h-52 transition-opacity ${writing ? 'opacity-50' : ''}`} />
                <p id="reply-hint" className="mt-1 text-xs text-ink-muted">Change anything you like. Nothing is posted until you post it.</p>
              </div>
              {alert}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Button size="lg" icon={copied ? Check : Copy} type="button" className="max-sm:w-full" onClick={() => void copy()} disabled={writing || !reply.text.trim()}>Copy reply</Button>
                <p role="status" className="text-sm text-ink-muted">{writing ? 'Writing another one…' : copied ? 'Copied. Now paste it under the review.' : ''}</p>
              </div>
              {current && (
                <div className="flex flex-wrap gap-2 border-t border-line pt-4">
                  {TONES.filter(tone => tone.value !== reply.tone).map(tone => (
                    <Button key={tone.value} variant="secondary" size="sm" type="button" disabled={writing} onClick={() => void write(review, tone.value)}>{tone.label}</Button>
                  ))}
                  <Button variant="secondary" size="sm" type="button" disabled={writing} onClick={() => void write(review, reply.tone)}>Try another</Button>
                  {previous && (
                    <Button variant="ghost" size="sm" icon={Undo2} type="button" disabled={writing}
                      onClick={() => { setReply(previous); setPrevious(reply); setCopied(false); setProblem(''); }}>Bring back the last one</Button>
                  )}
                </div>
              )}
            </div>
          ) : writing ? <Writing /> : <Example property={property?.name ?? 'Your property'} />}
        </section>
      </div>
    </div>
  );
}
