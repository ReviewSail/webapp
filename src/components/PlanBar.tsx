import { Link, useLocation } from 'react-router-dom';
import { useReviewSail } from '../context/ReviewSailContext';
import { useAuth } from '../context/AuthContext';
import { isAdmin } from '../lib/roles';
import { cn } from '../lib/utils';
import { startPlanLabel } from '../lib/plan';
import { billingTimezone, billingView, trialEndingSoon, whenDaysLeft } from '../lib/billingView';

type Bar = { lead: string; more: string; action: string; tone: 'quiet' | 'loud' | 'failed' };

const TONES = {
  quiet: { bar: 'border-b border-line bg-brand-50 text-ink', action: 'text-brand-700 hover:underline' },
  loud: { bar: 'bg-[#00306b] text-white', action: 'rounded-lg bg-white px-4 text-[#00306b] hover:bg-[#d5e6f5] focus-visible:ring-offset-[#00306b]' },
  failed: { bar: 'bg-[#a3231a] text-white', action: 'rounded-lg bg-white px-4 text-[#a3231a] hover:bg-[#fbe4e2] focus-visible:ring-offset-[#a3231a]' },
};

/**
 * On top of every page, for administrators: how long the free trial has left,
 * quietly at first and plainly in its last 3 days, or that the plan has stopped.
 * It goes once a card is saved. Settings → Billing says all this itself.
 */
export function PlanBar() {
  const { subscriptionStatus, currentPeriodEnd, cancelAtPeriodEnd, hasStripePlan, cardOnFile, locations, loading } = useReviewSail();
  const { role } = useAuth();
  const { pathname, search } = useLocation();
  const onBilling = pathname === '/settings' && new URLSearchParams(search).get('tab') === 'billing';
  if (!isAdmin(role) || loading || onBilling) return null;

  const view = billingView({ status: subscriptionStatus, currentPeriodEnd, cancelAtPeriodEnd, now: new Date(), timezone: billingTimezone(locations) });
  let bar: Bar | null = null;
  if (view.kind === 'past_due') {
    bar = { tone: 'failed', lead: 'Your last payment failed.', more: 'Nothing goes to guests until it’s fixed.', action: startPlanLabel('past_due', hasStripePlan) };
  } else if (view.kind === 'ended' && pathname !== '/dashboard') {
    bar = { tone: 'loud', lead: `Your ${hasStripePlan ? 'plan' : 'free trial'} has ended.`, more: `Nothing goes to guests until you ${hasStripePlan ? 'restart it' : 'start your plan'}.`, action: startPlanLabel('canceled', hasStripePlan) };
  } else if (view.kind === 'trial' && view.daysLeft !== null) {
    if (trialEndingSoon(view, cardOnFile)) {
      bar = { tone: 'loud', lead: `Your free trial ends ${whenDaysLeft(view.daysLeft)}.`, more: 'Add a card so your guests keep getting their messages.', action: 'Add a card' };
    } else if (!view.cancelled && cardOnFile === false) {
      bar = { tone: 'quiet', lead: `${view.daysLeft} days left`, more: 'of your free trial', action: 'Add a card' };
    }
  }
  if (!bar) return null;
  const tone = TONES[bar.tone];
  return (
    <section aria-label="Your plan" className={cn('shrink-0 px-4 text-[15px] md:px-8', bar.tone === 'quiet' ? 'py-1' : 'py-2.5', tone.bar)}>
      {/* As wide as the page below it (Layout), so the two line up. */}
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2">
      <p className="min-w-0"><strong className="font-semibold">{bar.lead}</strong> {bar.more}</p>
      <Link to="/settings?tab=billing" className={cn('inline-flex min-h-9 shrink-0 items-center font-semibold transition-colors pointer-coarse:min-h-11', tone.action)}>{bar.action}</Link>
      </div>
    </section>
  );
}
