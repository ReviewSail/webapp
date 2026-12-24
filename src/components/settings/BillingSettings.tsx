import { useState, type ComponentProps, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import { BellRing, CreditCard, MessageCircle, Star, Users, type LucideIcon } from 'lucide-react';
import { useReviewSail } from '../../context/ReviewSailContext';
import { useToast } from '../ui/Toast';
import { Button } from '../ui/Button';
import { PLAN_PRICE_MONTHLY, TRIAL_DAYS } from '../../lib/plan';
import {
  billingTimezone, billingView, staysAfter, staysWords, trialEndingSoon, upcomingStays, upcomingStaysWords,
  type StayCount,
} from '../../lib/billingView';

const INCLUDED: { icon: LucideIcon; title: string; words: string }[] = [
  { icon: MessageCircle, title: '“How was your stay?”', words: 'Every guest is asked after checkout, by text or email.' },
  { icon: Star, title: 'More Google reviews', words: 'One tap takes a guest to your review page.' },
  { icon: BellRing, title: 'Check-ins during the stay', words: 'Hear about a problem while you can still fix it.' },
  { icon: Users, title: 'Your whole team', words: 'Co-hosts and cleaners get their own sign-in.' },
];

/** "Dec 25, 2026", for a date on its own line. */
const fullDay = (date: Date) => format(date, 'MMM d, yyyy');

/**
 * Settings → Billing: where the account stands, with one clear action, what it
 * costs beside it and what the plan includes below. The free trial starts by itself when setup is finished; during it this
 * asks for a card, because without one sending stops when the trial ends.
 */
export function BillingSettings() {
  const {
    subscriptionStatus, currentPeriodEnd, cancelAtPeriodEnd, hasStripePlan, cardOnFile, orders, locations, loading,
    subscribe, startTrial, openBillingPortal,
  } = useReviewSail();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<'checkout' | 'trial' | 'portal' | 'card' | null>(null);

  const now = new Date();
  const view = billingView({ status: subscriptionStatus, currentPeriodEnd, cancelAtPeriodEnd, now, timezone: billingTimezone(locations) });
  /** "Dec 25", with the year only when it isn't this year. */
  const shortDay = (date: Date) => format(date, date.getFullYear() === now.getFullYear() ? 'MMM d' : 'MMM d, yyyy');

  const startPlan = async () => {
    setBusy('checkout');
    try {
      const result = await subscribe();
      if (result.success && result.url) {
        window.location.href = result.url;
        return;
      }
      toast.error(result.error || "Couldn't start checkout. Try again in a moment.");
    } finally {
      setBusy(null);
    }
  };

  const beginTrial = async () => {
    setBusy('trial');
    try {
      const result = await startTrial();
      if (result.success) toast.success('Your free trial has started.');
      else toast.error(result.error || 'We couldn’t start your free trial. Try again in a moment.');
    } finally {
      setBusy(null);
    }
  };

  const portal = async (addCard = false) => {
    setBusy(addCard ? 'card' : 'portal');
    try {
      const result = await openBillingPortal(addCard ? { addCard: true } : undefined);
      if (result.success && result.url) {
        window.location.href = result.url;
        return;
      }
      // The account has no Stripe customer yet, so there is nothing to manage.
      if (result.error === 'no_customer') {
        toast.info('There is no plan to manage yet.');
        return;
      }
      toast.error(result.error || "Couldn't open billing. Try again in a moment.");
    } finally {
      setBusy(null);
    }
  };

  // Until the account loads, every plan looks like no plan; don't pitch the
  // trial to someone who is already paying.
  if (loading) {
    return (
      <div role="status" className="h-72 animate-pulse rounded-[20px] bg-line/50">
        <span className="sr-only">Loading billing…</span>
      </div>
    );
  }

  const busyPortal = busy === 'portal';
  const keepPlan = <PanelButton onClick={() => portal()} loading={busyPortal}>Keep my plan</PanelButton>;
  const manage = <PanelButton onClick={() => portal()} loading={busyPortal}>Manage billing</PanelButton>;

  switch (view.kind) {
    case 'start': {
      const upcoming = upcomingStays(orders, locations, now);
      const setUp = locations.some(location => location.onboardingComplete);
      return (
        <Plan
          title="More Google reviews, without messaging every guest yourself"
          body={upcoming.count > 0 && <><span className="font-semibold text-white">{upcomingStaysWords(upcoming)}.</span> Nothing goes to these guests until your trial starts.</>}
          action={setUp
            ? <PanelButton onClick={beginTrial} loading={busy === 'trial'}>Start your {TRIAL_DAYS}-day free trial</PanelButton>
            : <PanelButton onClick={() => navigate('/dashboard')}>Finish setting up</PanelButton>}
          note={setUp ? 'No card needed. Cancel anytime.' : `Your ${TRIAL_DAYS}-day free trial starts by itself then. No card needed.`}
          price={[[`First ${TRIAL_DAYS} days`, '$0'], ['After that', PLAN_PRICE_MONTHLY]]}
        />
      );
    }

    case 'trial': {
      const { endsOn, daysLeft } = view;
      if (view.cancelled) {
        return (
          <Plan
            title={endsOn ? `Your free trial ends ${shortDay(endsOn)}` : 'Your free trial is ending'}
            body={`You cancelled it, so messages stop ${endsOn ? 'then' : 'when it ends'}. Keep your plan to keep them going.`}
            action={keepPlan}
            price={[[endsOn ? `After ${shortDay(endsOn)}` : 'After the trial', '$0']]}
          />
        );
      }

      const title = daysLeft === null ? 'Your free trial'
        : daysLeft === 0 ? 'Last day of your free trial' : `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left of your free trial`;
      const lastDay = daysLeft === 0;
      // Stripe gives whole days, so a card added on the last day is charged from tomorrow.
      const price: Price = lastDay && cardOnFile ? [['From today', PLAN_PRICE_MONTHLY]]
        : [['Today', '$0'], [lastDay ? 'From tomorrow' : endsOn ? `From ${shortDay(endsOn)}` : 'After the trial', PLAN_PRICE_MONTHLY]];
      const ending = trialEndingSoon(view, cardOnFile);
      const days = endsOn && daysLeft !== null && <TrialDays left={daysLeft} endsOn={endsOn} ending={ending} />;

      if (cardOnFile === true) {
        return (
          <Plan
            title={title}
            days={days}
            body={`Your card is saved. Your plan carries on by itself ${endsOn ? `on ${shortDay(endsOn)}` : 'when the trial ends'}.`}
            action={manage}
            price={price}
          />
        );
      }

      const after: StayCount = endsOn ? staysAfter(orders, locations, endsOn) : { count: 0, properties: [] };
      const stops = !endsOn ? 'when the trial ends' : lastDay ? 'today' : `on ${shortDay(endsOn)}`;
      return (
        <Plan
          title={title}
          days={days}
          body={<>
            Add a card so your guests keep getting their messages. Without one, they stop {stops}.
            {after.count > 0 && ` ${staysWords(after)} ${after.count === 1 ? 'checks out' : 'check out'} after that.`}
          </>}
          action={<PanelButton icon={CreditCard} onClick={() => (hasStripePlan ? portal(true) : startPlan())} loading={busy === 'card' || busy === 'checkout'}>Add a card</PanelButton>}
          note="You pay nothing today. Cancel anytime."
          price={price}
        />
      );
    }

    case 'active':
      return (
        <Plan
          title="Your plan is active"
          body="Your guests get their messages, at every property you have."
          action={manage}
          note="Change your card, get invoices, or cancel."
          price={[...(view.renewsOn ? [['Next payment', fullDay(view.renewsOn)] as [string, string]] : []), ['Your plan', PLAN_PRICE_MONTHLY]]}
        />
      );

    case 'cancelling':
      return (
        <Plan
          title={view.endsOn ? `Your plan ends ${shortDay(view.endsOn)}` : 'Your plan is set to end'}
          body={`Messages keep going until ${view.endsOn ? 'then' : 'the end of this billing period'}. After that, guests stop getting them.`}
          action={keepPlan}
          price={[[view.endsOn ? `After ${shortDay(view.endsOn)}` : 'After that', '$0']]}
        />
      );

    case 'ended': {
      const upcoming = upcomingStays(orders, locations, now);
      const what = hasStripePlan ? 'plan' : 'free trial';
      return (
        <Plan
          title={view.endedOn ? `Your ${what} ended ${shortDay(view.endedOn)}` : `Your ${what} has ended`}
          body={`Sending is paused.${upcoming.count > 0 ? ` ${staysWords(upcoming, { upcoming: true })} won’t get their messages.` : ''}`}
          action={<>
            {/* No second trial: checkout charges a returning account from day one. */}
            <PanelButton onClick={startPlan} loading={busy === 'checkout'}>{hasStripePlan ? 'Restart' : 'Start'} for {PLAN_PRICE_MONTHLY}</PanelButton>
            {hasStripePlan && <PanelButton quiet onClick={() => portal()} loading={busyPortal}>Past invoices</PanelButton>}
          </>}
          note="Cancel anytime."
          price={[['Today', '$15'], ['After that', PLAN_PRICE_MONTHLY]]}
        />
      );
    }

    case 'past_due':
      return (
        <Plan
          title="Payment failed"
          body="Nothing goes to guests until it’s fixed. Update your card to start again."
          action={<PanelButton icon={CreditCard} onClick={() => portal()} loading={busyPortal}>Update card</PanelButton>}
          price={[['Your plan', PLAN_PRICE_MONTHLY]]}
        />
      );
  }
}

/** What is paid when: "Today", "$0". */
type Price = [when: string, amount: string][];

/** The Overview's blue panel: where the plan stands and what to do, beside the price. */
function Plan({ title, days, body, action, note, price }: {
  title: string; days?: ReactNode; body?: ReactNode; action: ReactNode; note?: string; price: Price;
}) {
  return (
    <div className="space-y-8">
      <section aria-labelledby="billing-title" className="grid overflow-hidden rounded-[20px] bg-[#00306b] text-white lg:grid-cols-[minmax(0,1fr)_268px]">
        <div className="px-6 py-7 sm:p-9">
          <h2 id="billing-title" className="max-w-[20ch] text-balance text-[27px] font-bold leading-[1.15] tracking-[-0.02em] sm:text-[32px]">{title}</h2>
          {days}
          {body && <p className="mt-5 max-w-[52ch] text-pretty text-[16px] leading-relaxed text-[#d5e6f5]">{body}</p>}
          <div className="mt-7 flex flex-wrap gap-3">{action}</div>
          {note && <p className="mt-3 text-sm text-[#a9c4e2]">{note}</p>}
        </div>
        <dl className="flex flex-wrap gap-x-10 gap-y-6 bg-[#0a3f82] px-6 py-6 sm:px-9 lg:flex-col lg:justify-center lg:px-8">
          {price.map(([when, amount]) => <div key={when}>
            <dt className="text-sm text-[#bcd3ec]">{when}</dt>
            <dd className="tnum mt-0.5 text-[22px] font-bold tracking-[-0.02em]">{amount}</dd>
          </div>)}
        </dl>
      </section>
      <section aria-labelledby="included-title">
        <h2 id="included-title" className="text-lg font-semibold tracking-tight text-ink">Included, for every property</h2>
        <ul className="mt-4 grid gap-x-10 gap-y-6 sm:grid-cols-2">
          {INCLUDED.map(({ icon: Icon, title: name, words }) => <li key={name} className="flex gap-3.5">
            <Icon className="mt-0.5 h-6 w-6 shrink-0 text-brand-700" strokeWidth={1.7} aria-hidden="true" />
            <div>
              <h3 className="text-base font-semibold text-ink">{name}</h3>
              <p className="mt-0.5 text-pretty text-[15px] leading-normal text-ink-muted">{words}</p>
            </div>
          </li>)}
        </ul>
      </section>
    </div>
  );
}

/** The trial as its 14 days: those gone are dim, those left are lit. The title says the number. */
function TrialDays({ left, endsOn, ending }: { left: number; endsOn: Date; ending: boolean }) {
  // The last day is still a day to use.
  const lit = Math.min(TRIAL_DAYS, Math.max(1, left));
  return (
    <div className="mt-6 max-w-[460px]">
      <div className="flex gap-1 sm:gap-1.5" aria-hidden="true">
        {Array.from({ length: TRIAL_DAYS }, (_, day) => (
          <span key={day} className={`h-7 flex-1 rounded-[5px] ${day < TRIAL_DAYS - lit ? 'bg-white/15' : ending ? 'bg-[#ffc24d]' : 'bg-white'}`} />
        ))}
      </div>
      <p className="mt-2 text-right text-sm font-medium text-[#d5e6f5]">Ends {format(endsOn, 'EEEE, MMMM d')}</p>
    </div>
  );
}

function PanelButton({ quiet, ...props }: { quiet?: boolean } & ComponentProps<typeof Button>) {
  return <Button size="lg" {...props} className={`h-12 w-full px-6 text-base font-bold shadow-none focus-visible:ring-offset-[#00306b] sm:w-auto ${quiet
    ? 'border border-[#7fa6d1] bg-transparent text-white hover:bg-white/10 active:bg-white/15'
    : 'bg-white text-[#00306b] hover:bg-[#d5e6f5] active:bg-[#d5e6f5]'}`} />;
}
