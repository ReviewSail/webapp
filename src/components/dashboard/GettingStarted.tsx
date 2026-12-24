import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Camera, ChevronRight, MailCheck, MailOpen, MapPin, Star, type LucideIcon } from 'lucide-react';
import { useReviewSail, type Location } from '../../context/ReviewSailContext';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../ui/Toast';
import { PLAN_PRICE_MONTHLY, TRIAL_DAYS, startPlanLabel } from '../../lib/plan';
import { NEEDED, type GettingStartedItem } from '../../lib/gettingStarted';
import { guestTimeline } from '../../lib/guestPreview';
import { initialCheckin } from '../../lib/checkinChoice';
import { isUsableReviewUrl } from '../../lib/googleReviewUrl';
import { onlyAirbnb } from '../../lib/bookingSites';
import { cn } from '../../lib/utils';
import { WideLake } from './GuestPhone';
import { Button, buttonClass } from '../ui/Button';

/**
 * Shown to administrators after setup. The picture on top holds only what a
 * guest's first message still needs, and is then the page's heading. Below it,
 * what each guest will get, and what can wait. Each part goes as it is done.
 */
export function GettingStarted({ items, location, heading = 'h1' }: { items: GettingStartedItem[]; location: Location; heading?: 'h1' | 'h2' }) {
  const needed = items.filter(item => NEEDED.includes(item.key) && !item.done);
  const later = items.filter(item => !NEEDED.includes(item.key) && !item.done);
  // For a host who has had no guests yet. Airbnb guests get no messages, so there is no promise about them.
  const messages = needed.some(item => item.key === 'guests') && !onlyAirbnb(location.bookingSites);
  const waiting = messages ? later.filter(item => item.key !== 'test') : later;
  return (
    <div className="starter space-y-5">
      {needed.length > 0 && <NextStep items={needed} location={location} heading={heading} />}
      {(messages || waiting.length > 0) && <div className="starter-below">
        {messages && <GuestMessages location={location} tested={later.length === waiting.length} />}
        {waiting.length > 0 && <Later items={waiting} />}
      </div>}
    </div>
  );
}

function NextStep({ items, location, heading: Heading }: { items: GettingStartedItem[]; location: Location; heading: 'h1' | 'h2' }) {
  const { subscriptionStatus, hasStripePlan } = useReviewSail();
  const [failedPhoto, setFailedPhoto] = useState('');
  const photo = location.photoUrl && location.photoUrl !== failedPhoto ? location.photoUrl : null;
  const restarting = subscriptionStatus === 'canceled' || subscriptionStatus === 'past_due';
  const details = {
    plan: {
      why: subscriptionStatus === 'past_due' ? 'Nothing goes to guests until your payment is fixed.'
        : subscriptionStatus === 'canceled' ? `${hasStripePlan ? '' : 'Your free trial has ended. '}${PLAN_PRICE_MONTHLY}, all your properties included.`
        : `${TRIAL_DAYS} days free, then ${PLAN_PRICE_MONTHLY}. No card needed.`,
      action: restarting ? startPlanLabel(subscriptionStatus, hasStripePlan) : 'Start trial', href: '/settings?tab=billing',
    },
    guests: {
      why: onlyAirbnb(location.bookingSites) ? 'It’s kept here for your records.' : 'ReviewSail then writes to that guest for you, at the right time.',
      action: 'Add a booking', href: '/import',
    },
  };
  const of = (item: GettingStartedItem) => details[item.key as keyof typeof details];
  return (
    <section className="starter-hero" data-photo={photo ? '' : undefined} aria-labelledby="starter-heading">
      <div className="starter-picture">{photo ? <img src={photo} alt="" onError={() => setFailedPhoto(photo)} /> : <WideLake />}</div>
      <div className="starter-words">
        <Heading id="starter-heading" className="starter-title text-balance font-bold leading-[1.06] tracking-[-0.03em]">{items[0].label}</Heading>
        <p className="mt-3 max-w-[34ch] text-pretty text-[17px] leading-normal text-[#e3eefa]">{of(items[0]).why}</p>
        {/* One thing to press first; the other stays quieter. */}
        <div className="mt-6 flex flex-wrap gap-3">{items.map((item, index) => (
          <Link key={item.key} to={of(item).href} className={buttonClass({ variant: index === 0 ? 'onNavy' : 'onNavyQuiet', size: 'lg', className: 'max-sm:w-full' })}>{of(item).action}</Link>
        ))}</div>
      </div>
    </section>
  );
}

const PANEL = 'rounded-[20px] border border-line bg-card p-5 sm:p-7';

/** The messages this property's guests get, along their stay. */
function GuestMessages({ location, tested }: { location: Location; tested: boolean }) {
  const { busy, sendTest } = useTestEmail();
  const messages = guestTimeline({
    checkin: initialCheckin(location, true), google: isUsableReviewUrl(location.googlePlaceUrl ?? ''),
    arrival: location.usualArrival || '16:00', timezone: location.timezone || 'UTC',
  });
  return (
    <section className={PANEL} aria-labelledby="starter-messages-heading">
      <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="starter-messages-heading" className="text-xl font-semibold tracking-tight">What each guest gets</h2>
        {!tested && <Button variant="secondary" type="button" onClick={sendTest} disabled={busy}
          >{busy ? 'Sending…' : 'Email me a test'}</Button>}
      </div>
      <ol className="mt-6">{messages.map(({ when, what, why }) => (
        <li key={when} className="starter-message">
          <svg width="38" height="38" viewBox="0 0 34 34" aria-hidden="true">
            <rect width="34" height="34" rx="9" fill="#1a7fe8" /><rect x="6.5" y="9.5" width="21" height="15" rx="2.5" fill="#fff" />
            <path d="M7.5 11l9.5 7.5 9.5-7.5" fill="none" stroke="#1a7fe8" strokeWidth="1.6" />
          </svg>
          <div className="min-w-0">
            <p className="text-sm text-ink-muted">{when}</p>
            <p className="text-[17px] font-semibold leading-snug text-ink">{what}</p>
            <p className="mt-0.5 text-pretty text-[15px] leading-normal text-ink-muted">{why}</p>
          </div>
        </li>
      ))}</ol>
    </section>
  );
}

const LATER: Record<'google' | 'maps' | 'photo' | 'test' | 'booking', { icon: LucideIcon; why: string; href?: string }> = {
  google: { icon: Star, why: 'Guests get a button to review you on Google.', href: '/settings?tab=locations' },
  maps: { icon: MapPin, why: 'So guests also find you outside the booking sites.', href: '/settings?tab=locations#maps' },
  photo: { icon: Camera, why: 'Guests see it on their page and in their emails.', href: '/settings?tab=locations' },
  test: { icon: MailOpen, why: 'We email you the message guests get after checkout.' },
  booking: { icon: MailCheck, why: 'Approve ours there, or it may hold them back.' },
};

function Later({ items }: { items: GettingStartedItem[] }) {
  return (
    <section className={cn(PANEL, 'pb-2 sm:pb-3')} aria-labelledby="starter-later-heading">
      <h2 id="starter-later-heading" className="flex min-h-10 items-center text-xl font-semibold tracking-tight">When you have a minute</h2>
      <ul className="mt-2 divide-y divide-line">{items.map(item => <LaterRow key={item.key} item={item} />)}</ul>
    </section>
  );
}

function useTestEmail() {
  const { sendTestReviewRequest } = useReviewSail();
  const { session } = useAuth();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const sendTest = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await sendTestReviewRequest();
      if (result.success) toast.success(`Test sent to ${session?.user?.email}. Open it on your phone and tap through it.`, { duration: 8000 });
      else toast.error(result.error || 'We couldn’t send the test. Try again in a minute.');
    } finally { setBusy(false); }
  };
  return { busy, sendTest };
}

/** The whole row is what you press. */
function LaterRow({ item }: { item: GettingStartedItem }) {
  const { activeLocationId, updateLocationSettings } = useReviewSail();
  const { toast } = useToast();
  const test = useTestEmail();
  const [saving, setSaving] = useState(false);
  const [showHow, setShowHow] = useState(false);
  const { icon: Icon, why, href } = LATER[item.key as keyof typeof LATER];
  const tickOff = async (done: { bookingComReady: true } | { mapsDone: true }) => {
    if (!activeLocationId || saving) return;
    setSaving(true);
    try { await updateLocationSettings(activeLocationId, done); }
    catch { toast.error('We couldn’t save that. Try again.'); }
    finally { setSaving(false); }
  };
  const row = 'group flex w-full items-center gap-4 py-4 text-left disabled:opacity-50';
  const words = <>
    <Icon className="h-6 w-6 shrink-0 text-brand-700" strokeWidth={1.7} aria-hidden="true" />
    <span className="min-w-0 flex-1">
      <span className="block text-base font-semibold text-ink group-hover:text-brand-700">{item.label}</span>{' '}
      <span className="mt-0.5 block text-pretty text-[15px] leading-normal text-ink-muted">{test.busy ? 'Sending…' : why}</span>
    </span>
    <ChevronRight className={cn('h-5 w-5 shrink-0 text-ink-faint transition-transform', showHow && 'rotate-90')} aria-hidden="true" />
  </>;
  const small = 'inline-flex min-h-9 items-center text-[15px] font-semibold text-brand-700 hover:underline disabled:opacity-50 pointer-coarse:min-h-11';
  return (
    <li>
      {href ? <Link to={href} className={cn(row, item.key === 'maps' && 'pb-1')}>{words}</Link>
        : item.key === 'test' ? <button type="button" onClick={test.sendTest} disabled={test.busy} className={row}>{words}</button>
        : <button type="button" aria-expanded={showHow} onClick={() => setShowHow(open => !open)} className={row}>{words}</button>}
      {/* Nothing here can see the maps, so the host says when they are done. */}
      {item.key === 'maps' && <div className="flex flex-wrap gap-x-5 pb-3 pl-10">
        <button type="button" onClick={() => tickOff({ mapsDone: true })} disabled={saving} className={small}>I’ve done this</button>
        <button type="button" onClick={() => tickOff({ mapsDone: true })} disabled={saving} className={small}>Not for me</button>
      </div>}
      {item.key === 'booking' && showHow && <div className="pb-4 pl-10 text-[15px] leading-normal text-ink-muted">
        <p>In your Booking.com extranet’s messaging settings, approve emails from reviewsail.com and links to app.reviewsail.com. Otherwise Booking.com may hold the messages back.</p>
        <div className="mt-2 flex flex-wrap gap-x-5">
          <button type="button" onClick={() => tickOff({ bookingComReady: true })} disabled={saving} className={small}>I’ve done this</button>
          <button type="button" onClick={() => tickOff({ bookingComReady: true })} disabled={saving} className={small}>I don’t use Booking.com</button>
        </div>
      </div>}
    </li>
  );
}
