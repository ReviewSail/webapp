import { useState } from 'react';
import { Check, Copy, RotateCcw, Sparkles, Star } from 'lucide-react';
import { supabase } from '../integrations/supabase/client';
import { useReviewSail } from '../context/ReviewSailContext';
import { PageHeader } from '../components/ui/PageHeader';

type Tone = 'warm' | 'professional' | 'short';
const TONES: { value: Tone; label: string }[] = [
  { value: 'warm', label: 'Warm' },
  { value: 'professional', label: 'Professional' },
  { value: 'short', label: 'Short' },
];

const NOT_ON = 'Reply drafts are not switched on yet. Ask your ReviewSail admin to add the Claude key.';

/** The function answers errors as { error, code }; supabase-js keeps that body in error.context. */
async function problemText(error: any): Promise<string> {
  try {
    const body = await error?.context?.clone?.().json();
    if (body?.code === 'not_configured') return NOT_ON;
    if (typeof body?.error === 'string' && body.error) return body.error;
  } catch { /* not JSON */ }
  return 'The reply could not be written. Check your connection and try again.';
}

const choice = (active: boolean) => `inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
  active ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-line bg-card text-ink-muted hover:bg-canvas'}`;

export default function ReviewReply() {
  const { activeLocationId, locations } = useReviewSail();
  const property = locations.find(location => location.id === activeLocationId);

  const [reviewText, setReviewText] = useState('');
  const [rating, setRating] = useState<number | null>(null);
  const [tone, setTone] = useState<Tone>('warm');
  const [draft, setDraft] = useState('');
  const [writing, setWriting] = useState(false);
  const [problem, setProblem] = useState('');
  const [copied, setCopied] = useState(false);

  const write = async () => {
    if (!reviewText.trim() || !activeLocationId) return;
    setWriting(true);
    setProblem('');
    setCopied(false);
    try {
      const { data, error } = await supabase.functions.invoke('generate-review-reply', {
        body: { locationId: activeLocationId, reviewText: reviewText.trim(), rating, tone },
      });
      if (error) setProblem(await problemText(error));
      else if (data?.draft) setDraft(data.draft);
      else setProblem('The reply could not be written. Try again.');
    } catch {
      setProblem('The reply could not be written. Check your connection and try again.');
    } finally {
      setWriting(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setProblem('Copying did not work here. Select the reply and copy it by hand.');
    }
  };

  const startOver = () => {
    setReviewText(''); setRating(null); setTone('warm'); setDraft(''); setProblem(''); setCopied(false);
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Review replies" description="Paste a Google review and get a reply ready to post." />

      <section aria-label="The review" className="space-y-5 rounded-xl border border-line bg-card p-5 sm:p-6">
        {property && <p className="text-sm text-ink-muted">Replying as <span className="font-medium text-ink">{property.name}</span></p>}

        <div>
          <label htmlFor="review-text" className="block text-sm font-medium text-ink">The guest’s review</label>
          <textarea id="review-text" rows={5} value={reviewText} maxLength={4000}
            onChange={event => setReviewText(event.target.value)}
            placeholder="Paste the review here…"
            className="mt-1.5 w-full resize-y rounded-lg border border-line bg-card px-3 py-2.5 text-sm focus:border-brand-500 focus:ring-brand-500" />
          <p className="mt-1 text-xs text-ink-muted">The reply comes back in the same language as the review.</p>
        </div>

        <div className="flex flex-wrap gap-x-10 gap-y-5">
          <div>
            <p id="stars-label" className="text-sm font-medium text-ink">Stars they gave (optional)</p>
            <div role="radiogroup" aria-labelledby="stars-label" className="mt-1.5 flex gap-1">
              {[1, 2, 3, 4, 5].map(stars => (
                <button key={stars} type="button" role="radio" aria-checked={rating === stars}
                  aria-label={`${stars} ${stars === 1 ? 'star' : 'stars'}`}
                  onClick={() => setRating(rating === stars ? null : stars)}
                  className="rounded-md p-1.5 pointer-coarse:p-2.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
                  <Star aria-hidden="true" className={`h-6 w-6 ${rating !== null && stars <= rating ? 'fill-star text-star' : 'text-line'}`} />
                </button>
              ))}
            </div>
          </div>
          <div>
            <p id="tone-label" className="text-sm font-medium text-ink">Tone</p>
            <div role="radiogroup" aria-labelledby="tone-label" className="mt-1.5 flex flex-wrap gap-2">
              {TONES.map(option => (
                <button key={option.value} type="button" role="radio" aria-checked={tone === option.value}
                  onClick={() => setTone(option.value)} className={choice(tone === option.value)}>{option.label}</button>
              ))}
            </div>
          </div>
        </div>

        {problem && !draft && <p role="alert" className="rounded-lg bg-critical-soft p-3 text-sm text-critical">{problem}</p>}

        {!draft && (
          <button type="button" onClick={() => void write()} disabled={writing || !reviewText.trim() || !activeLocationId}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50 sm:w-auto">
            <Sparkles className={`h-4 w-4 ${writing ? 'animate-pulse' : ''}`} aria-hidden="true" />
            {writing ? 'Writing…' : 'Write a reply'}
          </button>
        )}
      </section>

      {draft && (
        <section aria-label="Reply draft" className="space-y-4 rounded-xl border border-line bg-card p-5 sm:p-6">
          <div>
            <label htmlFor="reply-text" className="block text-sm font-medium text-ink">Your reply</label>
            <textarea id="reply-text" rows={7} value={draft} onChange={event => setDraft(event.target.value)}
              className="mt-1.5 w-full resize-y rounded-lg border border-line bg-card px-3 py-2.5 text-sm leading-relaxed focus:border-brand-500 focus:ring-brand-500" />
            <p className="mt-1 text-xs text-ink-muted">Read it through and change anything before you post it on Google.</p>
          </div>
          {problem && <p role="alert" className="rounded-lg bg-critical-soft p-3 text-sm text-critical">{problem}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => void copy()}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700">
              {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
              {copied ? 'Copied' : 'Copy reply'}
            </button>
            <button type="button" onClick={() => void write()} disabled={writing}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-line px-4 text-sm font-medium text-ink hover:bg-canvas disabled:opacity-50">
              <RotateCcw className={`h-4 w-4 ${writing ? 'animate-spin' : ''}`} aria-hidden="true" />
              {writing ? 'Writing…' : 'Write another version'}
            </button>
            <button type="button" onClick={startOver} className="min-h-11 px-2 text-sm font-medium text-brand-700 hover:underline">Start over</button>
          </div>
        </section>
      )}
    </div>
  );
}
