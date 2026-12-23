import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Camera, Check, MailCheck, MailOpen, Star, type LucideIcon } from 'lucide-react';
import { useReviewSail, type Location } from '../../context/ReviewSailContext';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../ui/Toast';
import { PLAN_PRICE_MONTHLY, TRIAL_DAYS, startPlanLabel } from '../../lib/plan';
import { NEEDED, type GettingStartedItem } from '../../lib/gettingStarted';
import { guestTimeline } from '../../lib/guestPreview';
import { initialCheckin } from '../../lib/checkinChoice';
import { isUsableReviewUrl } from '../../lib/googleReviewUrl';
import { onlyAirbnb } from '../../lib/bookingSites';
import { MessageScene } from './GuestPhone';

/**
 * Shown to administrators after setup. The blue panel holds only what a guest's
 * first message still needs, beside those messages; everything that can wait is
 * a card below it. Each part goes away as it is done.
 */
export function GettingStarted({ items, location }: { items: GettingStartedItem[]; location: Location }) {
  const needed = items.filter(item => NEEDED.includes(item.key));
  const later = items.filter(item => !NEEDED.includes(item.key) && !item.done);
  const left = needed.filter(item => !item.done).length;
  return (
    <div className="starter space-y-7">
      {left > 0 && <NextSteps items={needed} left={left} location={location} />}
      {later.length > 0 && <section aria-labelledby="starter-later-heading">
        <h2 id="starter-later-heading" className="text-lg font-semibold tracking-tight">When you have a minute</h2>
        <ul className="starter-later mt-3">{later.map(item => <LaterCard key={item.key} item={item} />)}</ul>
      </section>}
    </div>
  );
}

function NextSteps({ items, left, location }: { items: GettingStartedItem[]; left: number; location: Location }) {
  const { subscriptionStatus, hasStripePlan } = useReviewSail();
  const restarting = subscriptionStatus === 'canceled' || subscriptionStatus === 'past_due';
  // Nobody to message, so no promise about messages either.
  const airbnbOnly = onlyAirbnb(location.bookingSites);
  const details = {
    plan: {
      why: subscriptionStatus === 'past_due' ? 'Nothing goes to guests until your payment is fixed.'
        : subscriptionStatus === 'canceled' ? `${hasStripePlan ? '' : 'Your free trial has ended. '}${PLAN_PRICE_MONTHLY}, all your properties included.`
        : `${TRIAL_DAYS} days free, then ${PLAN_PRICE_MONTHLY}. No card needed.`,
      action: restarting ? startPlanLabel(subscriptionStatus, hasStripePlan) : 'Start trial', href: '/settings?tab=billing',
    },
    guests: {
      why: airbnbOnly ? 'It’s kept here for your records.' : 'ReviewSail writes to that guest at the right time.',
      action: 'Add a booking', href: '/import',
    },
  };
  // One thing to press first; the other stays quieter.
  const first = items.find(item => !item.done)?.key;
  return (
    <section className="starter-panel" aria-labelledby="starter-heading">
      <div className="starter-steps">
        <h2 id="starter-heading" className="text-balance text-[26px] font-bold leading-[1.15] tracking-[-0.02em] sm:text-[30px]">
          {airbnbOnly ? 'One step left' : `${left === 1 ? 'One step' : 'Two steps'} until guests hear from you`}
        </h2>
        <ul className="mt-6 space-y-5">{items.map(({ key, label, done }) => {
          const { why, action, href } = details[key as keyof typeof details];
          return (
            <li key={key} className="flex gap-3.5">
              {done
                ? <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white text-[#00306b]"><Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" /></span>
                : <span className="mt-0.5 h-6 w-6 shrink-0 rounded-full border-2 border-[#7fa6d1]" aria-hidden="true" />}
              <div className="min-w-0">
                <p className={done ? 'text-lg font-semibold text-[#a9c4e2]' : 'text-lg font-semibold'}>{label}{done && <span className="sr-only"> (done)</span>}</p>
                {!done && <>
                  <p className="mt-0.5 text-[15px] leading-normal text-[#d5e6f5]">{why}</p>
                  <Link to={href} className={`mt-3 inline-flex h-11 items-center rounded-[10px] px-5 text-[15px] font-bold transition-colors focus-visible:ring-offset-[#00306b] ${
                    key === first ? 'bg-white text-[#00306b] hover:bg-[#d5e6f5]' : 'border border-[#7fa6d1] text-white hover:bg-white/10'}`}>{action}</Link>
                </>}
              </div>
            </li>
          );
        })}</ul>
      </div>
      {!airbnbOnly && <MessageScene label="What each guest gets, and when" place={location.name} messages={guestTimeline({
        checkin: initialCheckin(location, true), google: isUsableReviewUrl(location.googlePlaceUrl ?? ''),
        arrival: location.usualArrival || '16:00', timezone: location.timezone || 'UTC',
      })} />}
    </section>
  );
}

const LATER: Record<'google' | 'photo' | 'test' | 'booking', { icon: LucideIcon; why: string }> = {
  google: { icon: Star, why: 'Guests get a button to review you on Google.' },
  photo: { icon: Camera, why: 'Guests see it on their page and in their emails.' },
  test: { icon: MailOpen, why: 'We email you the message guests get after checkout.' },
  booking: { icon: MailCheck, why: 'Approve ours there, or it may hold them back.' },
};

function LaterCard({ item }: { item: GettingStartedItem }) {
  const { sendTestReviewRequest, activeLocationId, updateLocationSettings } = useReviewSail();
  const { session } = useAuth();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [showHow, setShowHow] = useState(false);
  const { icon: Icon, why } = LATER[item.key as keyof typeof LATER];
  const sendTest = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await sendTestReviewRequest();
      if (result.success) toast.success(`Test sent to ${session?.user?.email}. Open it on your phone and tap through it.`, { duration: 8000 });
      else toast.error(result.error || 'We couldn’t send the test. Try again in a minute.');
    } finally { setBusy(false); }
  };
  const markBookingReady = async () => {
    if (!activeLocationId || busy) return;
    setBusy(true);
    try { await updateLocationSettings(activeLocationId, { bookingComReady: true }); }
    catch { toast.error('We couldn’t save that. Try again.'); }
    finally { setBusy(false); }
  };
  const link = 'inline-flex min-h-9 items-center text-[15px] font-semibold text-brand-700 hover:underline disabled:opacity-50 pointer-coarse:min-h-11';
  const action: ReactNode = item.key === 'test'
    ? <button type="button" onClick={sendTest} disabled={busy} className={link}>{busy ? 'Sending…' : 'Email me a test'}</button>
    : item.key === 'booking'
    ? <button type="button" aria-expanded={showHow} onClick={() => setShowHow(open => !open)} className={link}>Show how</button>
    : <Link to="/settings?tab=locations" className={link}>{item.key === 'google' ? 'Add link' : 'Add a photo'}</Link>;
  return (
    <li className="flex gap-4 rounded-[14px] border border-line bg-card p-5">
      <Icon className="mt-0.5 h-6 w-6 shrink-0 text-brand-700" strokeWidth={1.7} aria-hidden="true" />
      <div className="min-w-0">
        <h3 className="text-base font-semibold text-ink">{item.label}</h3>
        <p className="mt-0.5 text-[15px] leading-normal text-ink-muted">{why}</p>
        <div className="mt-1.5">{action}</div>
        {item.key === 'booking' && showHow && <div className="mt-2 text-[15px] leading-normal text-ink-muted">
          <p>In your Booking.com extranet’s messaging settings, approve emails from reviewsail.com and links to app.reviewsail.com. Otherwise Booking.com may hold the messages back.</p>
          <div className="mt-2 flex flex-wrap gap-x-5">
            <button type="button" onClick={markBookingReady} disabled={busy} className={link}>I’ve done this</button>
            <button type="button" onClick={markBookingReady} disabled={busy} className={link}>I don’t use Booking.com</button>
          </div>
        </div>}
      </div>
    </li>
  );
}
