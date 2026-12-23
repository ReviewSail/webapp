import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import { AlertTriangle, CheckCircle2, CirclePause, Clock, CreditCard, Sparkles, type LucideIcon } from 'lucide-react';
import { useReviewSail } from '../../context/ReviewSailContext';
import { useToast } from '../ui/Toast';
import { Button } from '../ui/Button';
import { PLAN_PRICE_MONTHLY, TRIAL_DAYS } from '../../lib/plan';
import {
  billingView, staysAfter, staysWords, trialDaysWords, trialEndingSoon, upcomingStays, upcomingStaysWords, whenDaysLeft,
  type StayCount,
} from '../../lib/billingView';

const BENEFITS = [
  'Every guest gets a “How was your stay?” message after checkout',
  'A one-tap link takes them straight to your Google review page',
  'Check-ins during the stay, so you hear about a problem while you can still fix it',
  'Your co-host and cleaners get their own sign-in',
];

/** "Dec 25, 2026", for a date on its own line. */
const fullDay = (date: Date) => format(date, 'MMM d, yyyy');

/**
 * Settings → Billing: one card for where the account stands, with one clear
 * action. The free trial starts by itself when setup is finished; during it this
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
  const view = billingView({ status: subscriptionStatus, currentPeriodEnd, cancelAtPeriodEnd, now });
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
      <div role="status" className="h-48 animate-pulse rounded-2xl border border-line bg-card">
        <span className="sr-only">Loading billing…</span>
      </div>
    );
  }

  const manageButton = (label = 'Manage billing') => (
    <Button variant="secondary" onClick={() => portal()} loading={busy === 'portal'}>{label}</Button>
  );

  switch (view.kind) {
    case 'start': {
      const upcoming = upcomingStays(orders, locations, now);
      const setUp = locations.some(location => location.onboardingComplete);
      return (
        <BillingCard
          icon={Sparkles}
          tone="brand"
          title="More Google reviews, without messaging every guest yourself"
          body="ReviewSail checks in during each stay and asks every guest how it went, by text or email."
        >
          <ul className="mt-5 space-y-2.5">
            {BENEFITS.map((benefit) => (
              <li key={benefit} className="flex items-start gap-2.5 text-sm text-ink">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-positive" aria-hidden="true" />
                <span>{benefit}</span>
              </li>
            ))}
          </ul>
          {upcoming.count > 0 && (
            <Note lead={`${upcomingStaysWords(upcoming)}.`}>Nothing goes to these guests until your trial starts.</Note>
          )}
          <p className="mt-5 text-sm text-ink-muted">
            <span className="font-semibold text-ink">{PLAN_PRICE_MONTHLY} after the trial</span>, for your whole
            account: every property and your team.
          </p>
          <div className="mt-5">
            {setUp ? <>
              <Button size="lg" onClick={beginTrial} loading={busy === 'trial'} className="w-full sm:w-auto">
                Start your {TRIAL_DAYS}-day free trial
              </Button>
              <p className="mt-2 text-xs text-ink-faint">No card needed · Cancel anytime</p>
            </> : <>
              <Button size="lg" onClick={() => navigate('/dashboard')} className="w-full sm:w-auto">Finish setting up</Button>
              <p className="mt-2 text-xs text-ink-faint">Your {TRIAL_DAYS}-day free trial starts by itself then. No card needed.</p>
            </>}
          </div>
        </BillingCard>
      );
    }

    case 'trial': {
      const { endsOn, daysLeft } = view;
      if (view.cancelled) {
        return (
          <BillingCard
            icon={AlertTriangle}
            tone="caution"
            title={endsOn ? `Your free trial ends ${shortDay(endsOn)}` : 'Your free trial is ending'}
            body={`You cancelled it, so messages stop ${endsOn ? 'then' : 'when it ends'}. Keep your plan to keep them going.`}
          >
            <Actions>
              <Button size="lg" onClick={() => portal()} loading={busy === 'portal'} className="w-full sm:w-auto">Keep my plan</Button>
            </Actions>
          </BillingCard>
        );
      }

      const title = daysLeft === null ? 'Free trial'
        : `Free trial · ${trialDaysWords(daysLeft)}`;

      if (cardOnFile === true) {
        return (
          <BillingCard
            icon={CheckCircle2}
            tone="positive"
            title={title}
            body={`Your card is saved. Your plan carries on at ${PLAN_PRICE_MONTHLY}${endsOn ? ` from ${shortDay(endsOn)}` : ' when the trial ends'}.`}
          >
            <Actions>{manageButton()}</Actions>
          </BillingCard>
        );
      }

      const ending = trialEndingSoon(view, cardOnFile);
      const after: StayCount = endsOn ? staysAfter(orders, locations, endsOn) : { count: 0, properties: [] };
      const checkOut = after.count === 1 ? 'checks out' : 'check out';
      return (
        <BillingCard icon={Clock} tone={ending ? 'caution' : 'positive'} title={title} body={endsOn ? `Ends ${fullDay(endsOn)}.` : undefined}>
          {ending && daysLeft !== null ? (
            <Note tone="caution" lead={`Your trial ends ${whenDaysLeft(daysLeft)}.`}>
              Add a card so guests keep getting their messages.
              {after.count > 0 && endsOn && ` ${staysWords(after)} ${checkOut} after ${shortDay(endsOn)}.`}
            </Note>
          ) : (
            <Note lead="Add a card to keep messages going.">
              Without one, your plan stops {endsOn ? `on ${shortDay(endsOn)}` : 'when the trial ends'} and guests stop
              getting check-ins and “How was your stay?” messages.
              {after.count > 0 && ` ${staysWords(after)} ${checkOut} after that.`}
            </Note>
          )}
          <div className="mt-5">
            <Button size="lg" icon={CreditCard} onClick={() => (hasStripePlan ? portal(true) : startPlan())} loading={busy === 'card' || busy === 'checkout'} className="w-full sm:w-auto">
              Add a card
            </Button>
            <p className="mt-2 text-xs text-ink-faint">
              {PLAN_PRICE_MONTHLY}{endsOn ? ` from ${shortDay(endsOn)}` : ' after the trial'} · Cancel anytime
            </p>
          </div>
        </BillingCard>
      );
    }

    case 'active':
      return (
        <BillingCard
          icon={CheckCircle2}
          tone="positive"
          title="Your plan is active"
          body={`${PLAN_PRICE_MONTHLY} for every property and your team${view.renewsOn ? ` · Next payment ${fullDay(view.renewsOn)}` : ''}.`}
        >
          <Actions note="Change your card, get invoices, or cancel.">{manageButton()}</Actions>
        </BillingCard>
      );

    case 'cancelling':
      return (
        <BillingCard
          icon={AlertTriangle}
          tone="caution"
          title={view.endsOn ? `Your plan ends ${shortDay(view.endsOn)}` : 'Your plan is set to end'}
          body={`Messages keep going until ${view.endsOn ? 'then' : 'the end of this billing period'}. After that, guests stop getting them.`}
        >
          <Actions>
            <Button size="lg" onClick={() => portal()} loading={busy === 'portal'} className="w-full sm:w-auto">Keep my plan</Button>
          </Actions>
        </BillingCard>
      );

    case 'ended': {
      const upcoming = upcomingStays(orders, locations, now);
      const what = hasStripePlan ? 'plan' : 'free trial';
      return (
        <BillingCard
          icon={CirclePause}
          tone="caution"
          title={view.endedOn ? `Your ${what} ended ${shortDay(view.endedOn)}` : `Your ${what} has ended`}
          body={`Sending is paused.${upcoming.count > 0 ? ` ${staysWords(upcoming, { upcoming: true })} won’t get their messages.` : ''}`}
        >
          <div className="mt-5">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {/* No second trial: checkout charges a returning account from day one. */}
              <Button size="lg" onClick={startPlan} loading={busy === 'checkout'} className="w-full sm:w-auto">
                {hasStripePlan ? 'Restart' : 'Start'} for {PLAN_PRICE_MONTHLY}
              </Button>
              {hasStripePlan && <Button variant="ghost" onClick={() => portal()} loading={busy === 'portal'}>Past invoices</Button>}
            </div>
            <p className="mt-2 text-xs text-ink-faint">Charged today · Cancel anytime</p>
          </div>
        </BillingCard>
      );
    }

    case 'past_due':
      return (
        <BillingCard
          icon={AlertTriangle}
          tone="critical"
          title="Payment failed"
          body="Update your card to keep messages going. Stripe will try again in the meantime."
        >
          <Actions>
            <Button size="lg" icon={CreditCard} onClick={() => portal()} loading={busy === 'portal'} className="w-full sm:w-auto">
              Update card
            </Button>
          </Actions>
        </BillingCard>
      );
  }
}

const tones = {
  brand: { chip: 'bg-brand-50 text-brand-700', border: 'border-line' },
  positive: { chip: 'bg-positive-soft text-positive', border: 'border-line' },
  caution: { chip: 'bg-caution-soft text-caution', border: 'border-line' },
  critical: { chip: 'bg-critical-soft text-critical', border: 'border-critical/25' },
};

function BillingCard({ icon: Icon, tone, title, body, children }: {
  icon: LucideIcon;
  tone: keyof typeof tones;
  title: string;
  body?: string;
  children: React.ReactNode;
}) {
  const t = tones[tone];
  return (
    <section aria-labelledby="billing-title" className={`rounded-2xl border ${t.border} bg-card p-4 shadow-sm sm:p-6`}>
      <div className="flex items-start gap-3.5">
        <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${t.chip}`}>
          <Icon className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <h2 id="billing-title" className="text-lg font-bold leading-snug text-ink">{title}</h2>
          {body && <p className="mt-1 text-sm text-ink-muted">{body}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

/** One bold lead-in, then what it means for this host. */
function Note({ lead, tone, children }: { lead: string; tone?: 'caution'; children: React.ReactNode }) {
  return (
    <p className={`mt-5 rounded-xl px-4 py-3 text-sm leading-relaxed text-ink-muted ${tone === 'caution' ? 'bg-caution-soft' : 'bg-canvas'}`}>
      <span className={`font-semibold ${tone === 'caution' ? 'text-caution' : 'text-ink'}`}>{lead}</span> {children}
    </p>
  );
}

function Actions({ note, children }: { note?: string; children: React.ReactNode }) {
  return (
    <div className="mt-5">
      {children}
      {note && <p className="mt-2 text-xs text-ink-faint">{note}</p>}
    </div>
  );
}
