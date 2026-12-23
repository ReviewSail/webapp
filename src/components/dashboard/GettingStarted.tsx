import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import { useReviewSail } from '../../context/ReviewSailContext';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../ui/Toast';
import { startPlanLabel } from '../../lib/plan';
import type { GettingStartedItem, GettingStartedKey } from '../../lib/gettingStarted';

const ACTIONS: Record<Exclude<GettingStartedKey, 'setup' | 'test' | 'booking'>, { label: string; href: string }> = {
  google: { label: 'Add link', href: '/settings?tab=locations' },
  photo: { label: 'Add a photo', href: '/settings?tab=locations' },
  guests: { label: 'Add guests', href: '/import' },
  // Named for what the row asks; the price is on the same page.
  plan: { label: 'Start trial', href: '/settings?tab=billing' },
};

/** Shown to administrators after setup, until every step is done. */
export function GettingStarted({ items }: { items: GettingStartedItem[] }) {
  const { sendTestReviewRequest, activeLocationId, updateLocationSettings, subscriptionStatus } = useReviewSail();
  const [showHow, setShowHow] = useState(false);
  const [marking, setMarking] = useState(false);
  const { session } = useAuth();
  const { toast } = useToast();
  const [sending, setSending] = useState(false);
  const done = items.filter(item => item.done).length;
  const sendTest = async () => {
    if (sending) return;
    setSending(true);
    try {
      const result = await sendTestReviewRequest();
      if (result.success) toast.success(`Test sent to ${session?.user?.email}. Open it on your phone and tap through it.`, { duration: 8000 });
      else toast.error(result.error || 'We couldn’t send the test. Try again in a minute.');
    } finally { setSending(false); }
  };
  const markBookingReady = async () => {
    if (!activeLocationId || marking) return;
    setMarking(true);
    try { await updateLocationSettings(activeLocationId, { bookingComReady: true }); }
    catch { toast.error('We couldn’t save that. Try again.'); }
    finally { setMarking(false); }
  };
  const link = 'inline-flex min-h-9 pointer-coarse:min-h-11 items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline';
  return (
    <section className="max-w-[660px] rounded-xl border border-line bg-card px-5 sm:px-6" aria-labelledby="getting-started-heading">
      <div className="flex items-baseline justify-between gap-3 pt-5">
        <h2 id="getting-started-heading" className="text-lg font-semibold tracking-tight">Getting started</h2>
        <span className="tnum text-sm text-ink-muted">{done} of {items.length} done</span>
      </div>
      <ul className="mt-2 divide-y divide-line">{items.map(item => <li key={item.key} className="flex min-h-14 flex-wrap items-center justify-between gap-x-6 gap-y-1 py-3">
        <span className="flex items-center gap-3">
          {item.done
            ? <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-700 text-white"><Check className="h-3 w-3" aria-hidden="true" /></span>
            : <span className="h-5 w-5 shrink-0 rounded-full border-2 border-line" aria-hidden="true" />}
          <span className={item.done ? 'text-sm text-ink-muted' : 'text-sm font-medium text-ink'}>{item.label}<span className="sr-only">{item.done ? ' (done)' : ''}</span></span>
        </span>
        {item.done || item.key === 'setup' ? null : item.key === 'booking'
          ? <button type="button" aria-expanded={showHow} onClick={() => setShowHow(open => !open)} className={link}>Show how</button>
          : item.key === 'test'
          ? <button type="button" onClick={sendTest} disabled={sending} className={`${link} disabled:opacity-50`}>{sending ? 'Sending…' : 'Email me a test'}<ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /></button>
          : <Link to={ACTIONS[item.key].href} className={link}>{item.key === 'plan' && (subscriptionStatus === 'canceled' || subscriptionStatus === 'past_due') ? startPlanLabel(subscriptionStatus) : ACTIONS[item.key].label}<ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /></Link>}
        {item.key === 'booking' && !item.done && showHow && <div className="w-full rounded-lg bg-canvas p-4 text-sm leading-relaxed text-ink-muted">
          <p>In your Booking.com extranet’s messaging settings, approve emails from reviewsail.com and links to app.reviewsail.com. Otherwise Booking.com may hold the messages back.</p>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
            <button type="button" onClick={markBookingReady} disabled={marking} className={`${link} disabled:opacity-50`}>I’ve done this</button>
            <button type="button" onClick={markBookingReady} disabled={marking} className="inline-flex min-h-9 pointer-coarse:min-h-11 items-center text-sm text-ink-muted hover:underline disabled:opacity-50">I don’t use Booking.com</button>
          </div>
        </div>}
      </li>)}</ul>
    </section>
  );
}
