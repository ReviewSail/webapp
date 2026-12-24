import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ClipboardPaste, Copy, ExternalLink, Home, Sparkles, Undo2, User } from 'lucide-react';
import { supabase } from '../integrations/supabase/client';
import { useReviewSail, type Location } from '../context/ReviewSailContext';
import { takesSite } from '../lib/bookingSites';
import { hasPlan } from '../lib/plan';
import { bookingReviewsPage, googleReviewsPage, openBeside } from '../lib/reviewPages';
import { cn } from '../lib/utils';
import { PageHeader } from '../components/ui/PageHeader';
import { Button, buttonClass } from '../components/ui/Button';
import { BUSINESS_PROFILE_URL } from '../components/settings/ReviewLinkHelp';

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

/** The card around it is the box, and shows where the cursor is. */
const BARE = 'block border-0 bg-transparent p-0 outline-none focus:ring-0 focus-visible:ring-0 focus-visible:ring-offset-0';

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

type Site = { name: string; href: string };
const BOOKING_SIGN_IN = 'https://admin.booking.com/';
const AIRBNB_REVIEWS = 'https://www.airbnb.com/progress/reviews';

/** The sites this property has reviews on: where to read them, and where the owner answers. */
function reviewSites(property: Location): { read: Site[]; post: Site[]; needsBookingPage: boolean } {
  const booking = takesSite(property.bookingSites, 'booking_com');
  const airbnb = takesSite(property.bookingSites, 'airbnb') ? [{ name: 'Airbnb', href: AIRBNB_REVIEWS }] : [];
  const page = property.bookingPageUrl;
  return {
    read: [
      { name: 'Google', href: googleReviewsPage(property.googlePlaceUrl, property.name) },
      ...(booking ? [{ name: 'Booking.com', href: page ? bookingReviewsPage(page) : BOOKING_SIGN_IN }] : []),
      ...airbnb,
    ],
    post: [
      { name: 'Google', href: BUSINESS_PROFILE_URL },
      ...(booking ? [{ name: 'Booking.com', href: BOOKING_SIGN_IN }] : []),
      ...airbnb,
    ],
    needsBookingPage: booking && !page,
  };
}

function SiteLinks({ label, sites }: { label: string; sites: Site[] }) {
  return (
    <ul aria-label={label} className="flex flex-wrap gap-2">
      {sites.map(({ name, href }) => (
        <li key={name} className="max-sm:flex-1">
          <a href={href} target="_blank" rel="noopener noreferrer" onClick={event => openBeside(event, href)}
            className={buttonClass({ variant: 'secondary', className: 'max-sm:w-full max-sm:px-3' })}>
            {name}<ExternalLink className="h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
          </a>
        </li>
      ))}
    </ul>
  );
}

const CARD = 'rounded-2xl border border-line bg-card shadow-sm';
const FACE = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-full';

function PropertyPicture({ url }: { url?: string }) {
  const [failed, setFailed] = useState('');
  return url && url !== failed
    ? <img src={url} alt="" onError={() => setFailed(url)} className="h-10 w-10 shrink-0 rounded-full object-cover" />
    : <span className={`${FACE} bg-brand-600 text-white`} aria-hidden="true"><Home className="h-[18px] w-[18px]" /></span>;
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

  const sites = property && reviewSites(property);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader title="Review replies" description="Copy a guest’s review and paste it here. The reply is written for you, and you decide what gets posted." />

      {!needsPlan && sites && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
          <p className="text-[15px] font-medium text-ink max-sm:w-full">Open your reviews on</p>
          <SiteLinks label="Open your reviews" sites={sites.read} />
          {sites.needsBookingPage && (
            <p className="w-full text-sm text-ink-muted">
              Booking.com opens its sign-in page. <Link to="/settings?tab=locations#booking-page" className="font-medium text-brand-700 underline underline-offset-2">Add your Booking.com page</Link> to go straight to the reviews.
            </p>
          )}
        </div>
      )}

      {/* The review with its reply under it, the way guests see them. */}
      <div>
        <section aria-label="The review" className={`${CARD} flex gap-3 p-4 focus-within:border-brand-500 sm:gap-4 sm:p-6`}>
          <span className={`${FACE} bg-[#f3d9c4] text-[#7a3b12] max-sm:hidden`} aria-hidden="true"><User className="h-[18px] w-[18px]" /></span>
          <div className="min-w-0 flex-1">
            <label htmlFor="review-text" className="block text-lg font-semibold leading-tight tracking-tight text-ink sm:pt-2">The guest’s review</label>
            <textarea id="review-text" ref={box} rows={started ? 2 : 3} value={review} disabled={needsPlan} maxLength={MAX_REVIEW}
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
              className={cn(FIELD, BARE, 'mt-2 max-h-96', started ? 'min-h-14' : 'min-h-24')} />
            {!reply && alert && <div className="mt-3">{alert}</div>}
            {needsPlan ? (
              <p className="mt-3 text-sm font-medium text-ink">Review replies come with your plan.</p>
            ) : !review.trim() ? (
              <Button size="lg" icon={ClipboardPaste} type="button" className="mt-4 max-sm:w-full" onClick={() => void pasteReview()} disabled={!activeLocationId}>Paste the review</Button>
            ) : !writing && !current ? (
              <Button size="lg" icon={Sparkles} type="button" className="mt-4 max-sm:w-full" onClick={() => void write(review)} disabled={!activeLocationId}>Write a reply</Button>
            ) : null}
          </div>
        </section>

        <section ref={replyPanel} aria-label="The reply" className="relative ml-5 scroll-my-4 pt-6 before:absolute before:left-8 before:top-0 before:h-6 before:w-0.5 before:bg-brand-300 sm:ml-14">
          {reply ? (
            <div className={`${CARD} focus-within:border-brand-500`}>
              <div className="flex gap-3 p-4 sm:gap-4 sm:p-6">
                <div className="max-sm:hidden"><PropertyPicture url={property?.photoUrl} /></div>
                <div className="min-w-0 flex-1">
                  <label htmlFor="reply-text" className="block text-lg font-semibold leading-tight tracking-tight text-ink">Your reply</label>
                  <p id="reply-hint" className="mt-0.5 text-sm leading-snug text-ink-muted">Change anything you like. Nothing is posted until you post it.</p>
                  <textarea id="reply-text" rows={7} value={reply.text} readOnly={writing} aria-describedby="reply-hint"
                    onChange={event => { setReply({ ...reply, text: event.target.value }); setCopied(false); }}
                    className={cn(FIELD, BARE, 'mt-3 min-h-32 transition-opacity', writing && 'opacity-50')} />
                  {current && (
                    <div role="group" aria-label="Change the reply" className="mt-3 flex flex-wrap gap-2">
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
              </div>
              <div className="space-y-4 border-t border-line p-4 sm:py-5 sm:pl-20 sm:pr-6">
                {alert}
                <div className="flex flex-wrap gap-3">
                  <Button size="lg" icon={copied ? Check : Copy} type="button" className="max-sm:w-full" onClick={() => void copy()} disabled={writing || !reply.text.trim()}>Copy reply</Button>
                  <Button variant="secondary" size="lg" type="button" className="max-sm:w-full" onClick={nextReview}>Next review</Button>
                </div>
                <p role="status" className={cn('text-[15px] empty:hidden', copied ? 'font-medium text-ink' : 'text-ink-muted')}>{writing ? 'Writing another one…' : copied ? 'Copied. Now post it under the review.' : ''}</p>
                {copied && !writing && sites && (
                  <div className="!mt-2 space-y-2.5">
                    <p className="text-sm text-ink-muted">Sign in there as the property’s owner:</p>
                    <SiteLinks label="Post your reply" sites={sites.post} />
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="flex gap-3 rounded-2xl border border-dashed border-ink-faint/60 p-4 sm:gap-4 sm:p-6">
              <PropertyPicture url={property?.photoUrl} />
              <div className="min-w-0 flex-1">
                <p className="break-words text-base font-semibold leading-tight text-ink">{property?.name ?? 'Your property'}</p>
                {writing ? (
                  <div role="status">
                    <p className="mt-1.5 flex items-center gap-2 text-[15px] text-ink"><Sparkles className="h-4 w-4 text-brand-700 motion-safe:animate-pulse" aria-hidden="true" />Writing your reply…</p>
                    <div aria-hidden="true" className="mt-4 space-y-3 pb-1 motion-safe:animate-pulse">
                      {['w-full', 'w-11/12', 'w-3/5'].map(width => <div key={width} className={`h-3 rounded-full bg-line ${width}`} />)}
                    </div>
                  </div>
                ) : (
                  <p className="mt-1.5 text-pretty text-[15px] leading-relaxed text-ink-muted">Your reply appears here, in the guest’s language. You can change it before you post it.</p>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
