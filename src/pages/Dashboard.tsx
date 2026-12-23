import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useOutletContext, useSearchParams } from 'react-router-dom';
import { ArrowRight, FileUp, MessageSquare } from 'lucide-react';
import { useReviewSail } from '../context/ReviewSailContext';
import { useAuth } from '../context/AuthContext';
import { isAdmin } from '../lib/roles';
import { dashboardSummary } from '../lib/dashboardSummary';
import { friendlySendHour, safeTimezone, timezoneCity } from '../lib/timezones';
import { isUsableReviewUrl } from '../lib/googleReviewUrl';
import { Notice } from '../components/ui/Notice';
import { Button } from '../components/ui/Button';
import { PageHeader } from '../components/ui/PageHeader';
import { OnboardingWizard } from '../components/dashboard/OnboardingWizard';
import { SetupReady } from '../components/dashboard/SetupReady';
import type { PageFrame } from '../components/Layout';
import { ComingUp } from '../components/dashboard/ComingUp';
import { GettingStarted } from '../components/dashboard/GettingStarted';
import { gettingStarted } from '../lib/gettingStarted';
import { limitNotice } from '../lib/sendingLimits';
import { SUPPORT_EMAIL } from '../lib/support';
import { useSetupReady } from '../lib/setupFocus';
import { cn } from '../lib/utils';
import { billingView, trialDaysWords, trialEndingSoon, whenDaysLeft } from '../lib/billingView';

// Stripe tells ReviewSail about a new plan separately, often a few seconds
// after the host is back. Ask every 3 seconds for half a minute, then stop.
const PLAN_CHECKS = 10;
const PLAN_CHECK_MS = 3_000;

export default function Dashboard() {
  const { role } = useAuth();
  const { activeLocationId, locations, reviewRequests, orders, customers, feedbacks, subscriptionStatus, currentPeriodEnd, cancelAtPeriodEnd, hasStripePlan, cardOnFile, sendingLimits, messageEvents, loading, dashboardLoading, dashboardError, refreshData, refreshPlan } = useReviewSail();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const update = () => setNow(new Date());
    const timer = window.setInterval(update, 60_000);
    window.addEventListener('focus', update);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', update); };
  }, []);
  const [refreshing, setRefreshing] = useState(false);
  const activeLoc = locations.find(location => location.id === activeLocationId);
  const admin = isAdmin(role);
  const ready = !!activeLoc?.onboardingComplete;
  const wholeScreen = !!useOutletContext<PageFrame | undefined>()?.wholeScreen;
  const justSetUp = useSetupReady(activeLocationId) && ready && admin;
  const paid = subscriptionStatus === 'active' || subscriptionStatus === 'trialing';
  const channelsEnabled = !!activeLoc && (activeLoc.enableEmail || activeLoc.enableSms);
  const busy = loading || dashboardLoading;
  const summary = useMemo(() => activeLoc ? dashboardSummary({
    locationId: activeLoc.id, timezone: activeLoc.timezone || 'UTC', orders, requests: reviewRequests,
    events: messageEvents, feedbacks, customers, enableEmail: activeLoc.enableEmail, enableSms: activeLoc.enableSms, now,
  }) : null, [activeLoc, orders, reviewRequests, messageEvents, feedbacks, customers, now]);
  const backFromCheckout = admin && searchParams.get('checkout_success') === 'true';
  const [planChecks, setPlanChecks] = useState(0);
  const confirmingPlan = backFromCheckout && !paid && planChecks < PLAN_CHECKS;
  useEffect(() => {
    if (!confirmingPlan || busy) return;
    const timer = window.setTimeout(() => {
      void refreshPlan().catch(() => { /* The next check tries again. */ }).finally(() => setPlanChecks(count => count + 1));
    }, PLAN_CHECK_MS);
    return () => window.clearTimeout(timer);
  }, [confirmingPlan, busy, planChecks, refreshPlan]);
  const dismissCheckout = () => setSearchParams(params => { params.delete('checkout_success'); return params; }, { replace: true });
  const retry = async () => {
    setRefreshing(true);
    try { await refreshData(); } finally { setRefreshing(false); }
  };
  if (searchParams.get('tab') === 'feedback') return <Navigate to="/inbox" replace />;
  if (busy) return <div role="status" className="space-y-6"><span className="sr-only">Loading your overview…</span><div aria-hidden="true" className="animate-pulse space-y-6"><div className="h-8 w-48 rounded bg-line" /><div className="h-56 rounded-xl bg-line/50" /><div className="h-28 rounded-xl bg-line/30" /></div></div>;
  if (dashboardError) return <div className="space-y-6"><PageHeader title="Overview" /><Notice tone="critical" title="We couldn’t load your overview" action={<Button onClick={retry} loading={refreshing}>Try again</Button>}>Your saved information hasn’t changed. Refresh to try loading it again.</Notice></div>;
  if (!activeLoc || !summary) return <div className="space-y-6"><PageHeader title="Overview" /><Notice title="Choose a property to get started" action={admin ? <Button onClick={() => navigate('/settings?tab=locations')}>Manage properties</Button> : undefined}>Select a property from the header{admin ? ' or add one in Settings.' : ', or ask your administrator for access.'}</Notice></div>;

  // Until every step is done, this guides an administrator; it stands in for
  // the separate photo prompt and the first-guests card. It has the one place
  // to subscribe, so nothing below repeats it.
  const steps = ready && admin ? gettingStarted({ location: activeLoc, orders, paid, status: subscriptionStatus, hadPlan: hasStripePlan }) : [];
  const plural = (count: number) => count === 1 ? 'message' : 'messages';
  const { helpPageNotes: help, earlierNotes: earlier } = summary;
  const outsideNumbers = help && earlier ? `Also ${help} ${plural(help)} from your help page, and ${earlier} from guests asked before these 30 days.`
    : help ? `Also ${help} ${plural(help)} from your help page.`
    : earlier ? `Also ${earlier} ${plural(earlier)} from guests asked before these 30 days.` : null;
  const showSteps = steps.some(step => !step.done);
  // In a free trial's last days without a card, sending stops when it ends.
  const billing = billingView({ status: subscriptionStatus, currentPeriodEnd: currentPeriodEnd ?? null, cancelAtPeriodEnd: !!cancelAtPeriodEnd, now });
  const trialEnds = admin && billing.kind === 'trial' && billing.daysLeft !== null && trialEndingSoon(billing, cardOnFile ?? null) ? whenDaysLeft(billing.daysLeft) : null;
  const trialLeft = admin && billing.kind === 'trial' && billing.daysLeft !== null ? trialDaysWords(billing.daysLeft) : null;
  const limit = admin ? limitNotice(sendingLimits) : null;
  const attention = [
    ...(limit ? [{ ...limit, href: `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Our sending limit')}`, action: 'Ask for more' }] : []),
    ...(summary.unread > 0 ? [{ title: `${summary.unread} unread guest ${summary.unread === 1 ? 'message' : 'messages'}`, description: 'Guests wrote to you privately.', href: '/inbox', action: 'Read messages' }] : []),
    ...(ready && activeLoc.googlePlaceUrl?.trim() && !isUsableReviewUrl(activeLoc.googlePlaceUrl) ? [{ title: 'Your Google review link needs attention', description: 'Guests need a valid link to reach your review page.', href: admin ? '/settings?tab=locations' : '/inbox', action: admin ? 'Update review link' : 'Ask your administrator', adminOnlyAction: !admin }] : []),
    ...(ready && admin && !showSteps && !activeLoc.photoPath ? [{ title: 'Add a photo of your property', description: 'Guests see it on your review page and in their emails.', href: '/settings?tab=locations', action: 'Add a photo' }] : []),
    ...(ready && !channelsEnabled ? [{ title: 'Email and text messages are off', description: 'Turn one on so guests get their messages.', href: '/settings?tab=locations', action: admin ? 'Open settings' : 'Ask your administrator', adminOnlyAction: !admin }] : []),
    ...(ready && channelsEnabled && summary.missingContact > 0 ? [{ title: `${summary.missingContact} ${summary.missingContact === 1 ? 'guest has' : 'guests have'} no email or phone yet`, description: 'Add their contact details so their message can go out.', href: '/guests?filter=contact', action: 'Check guests' }] : []),
    ...(admin && subscriptionStatus === 'past_due' ? [{ title: 'Your payment needs attention', description: 'Review billing to check whether automated sending can continue.', href: '/settings?tab=billing', action: 'Review billing' }] : []),
    ...(trialEnds ? [{ title: `Your free trial ends ${trialEnds}`, description: 'Add a card so guests keep getting their messages.', href: '/settings?tab=billing', action: 'Add a card' }] : []),
  ];
  // One short line: is sending on, and when do messages go.
  // Without a plan, the getting-started panel says what is missing.
  const status = !channelsEnabled ? 'Sending paused · Email and text messages are off'
    : confirmingPlan ? 'Sending starts once your plan is confirmed'
    : admin && !paid ? undefined
    : `${admin ? 'Sending on' : 'Sending set up'} · from ${friendlySendHour(activeLoc.preferredSendHour ?? 10)}, ${timezoneCity(activeLoc.timezone || 'UTC')} time`;
  const accessDenied = searchParams.get('access_denied') === 'true' && <Notice tone="caution" title="Access restricted">Ask an administrator for access to that area.</Notice>;
  const checkout = backFromCheckout && <div role="status">
    {paid ? <Notice tone="positive" title={subscriptionStatus === 'trialing' ? 'Your card is saved' : 'Your plan is on'} onDismiss={dismissCheckout}>{subscriptionStatus === 'trialing' ? 'Your plan carries on when the free trial ends.' : 'You can see the details in Settings, under Billing.'}</Notice>
      : confirmingPlan ? <Notice title="Confirming your plan…">This can take a minute.</Notice>
      : <Notice tone="caution" title="We can’t see your plan yet" action={<Button size="sm" variant="secondary" onClick={() => setPlanChecks(0)}>Check again</Button>}>If it still isn’t here in a few minutes, email {SUPPORT_EMAIL}.</Notice>}
  </div>;
  // Its own words cover the plan, except one that never shows up.
  if (justSetUp) return <>{!paid && !confirmingPlan && checkout}<SetupReady location={activeLoc} status={subscriptionStatus} hadPlan={hasStripePlan} confirmingPlan={confirmingPlan} /></>;
  const needsAttention = attention.length > 0 ? <section className="rounded-xl border border-line bg-card px-5 sm:px-6" aria-labelledby="attention-heading">
        <h2 id="attention-heading" className="pt-5 text-lg font-semibold tracking-tight">Needs your attention</h2>
        <div className="divide-y divide-line">{attention.map(item => <div key={item.title} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-4"><div><h3 className="text-sm font-medium text-ink">{item.title}</h3><p className="mt-1 text-sm text-ink-muted">{item.description}</p></div>{item.adminOnlyAction ? <span className="text-sm text-ink-muted">{item.action}</span> : item.href.startsWith('mailto:')
          ? <a href={item.href} className="inline-flex min-h-9 items-center text-sm font-medium text-brand-700 hover:underline">{item.action}</a>
          : <Link to={item.href} className="inline-flex min-h-9 items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline">{item.action}<ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /></Link>}</div>)}</div>
      </section> : null;
  // Setup asks its own questions as the page's heading, so there is no other.
  if (!ready && admin) return (
    <div className={wholeScreen ? 'flex flex-1 flex-col' : 'space-y-6'}>
      {(accessDenied || checkout || needsAttention) && <div className={cn('space-y-4', wholeScreen && 'px-5 pt-5 md:px-8')}>{accessDenied}{checkout}{needsAttention}</div>}
      <div className={wholeScreen ? 'flex flex-1 flex-col' : 'setup-framed overflow-hidden rounded-2xl border border-line'}><OnboardingWizard /></div>
    </div>
  );
  return (
    <div className="space-y-6 sm:space-y-7">
      <PageHeader title="Overview" description={ready && (status || trialLeft) ? <>
        {status && <p>{status}</p>}
        {trialLeft && <p><Link to="/settings?tab=billing" className="font-medium text-brand-700 hover:underline">Free trial: {trialLeft}</Link></p>}
      </> : undefined} action={ready && summary.hasActivity ? <Button size="lg" icon={FileUp} onClick={() => navigate('/import')}>Add guests</Button> : undefined} />
      {accessDenied}
      {checkout}
      {needsAttention}

      {/* Staff: says that an administrator is setting the property up. */}
      <OnboardingWizard />
      {showSteps && <GettingStarted items={steps} location={activeLoc} />}

      {ready && !summary.hasActivity && !showSteps && <section className="max-w-[660px] rounded-xl border border-line bg-card p-6 sm:p-8">
        <div className="mb-5 flex h-11 w-11 items-center justify-center rounded-lg bg-brand-50 text-brand-700"><MessageSquare className="h-5 w-5" aria-hidden="true" /></div>
        <h2 className="text-2xl font-semibold tracking-tight">Start with your first guests</h2><p className="mt-2 max-w-lg text-sm leading-relaxed text-ink-muted">Upload a checkout report or add a guest by hand. What they tell you will appear here.</p>
        <div className="my-5 rounded-lg bg-canvas p-4 text-sm text-ink-muted">After checkout, each guest you add gets a short message asking how their stay was.</div>
        <div className="flex flex-wrap items-center gap-4"><Button size="lg" icon={FileUp} onClick={() => navigate('/import')}>Add your first guests</Button>{admin && <Link to="/settings?tab=locations" className="inline-flex items-center text-sm font-medium text-brand-700 hover:underline pointer-coarse:min-h-11">Review sending settings</Link>}</div>
      </section>}

      {ready && summary.hasActivity && <>
        {/* Staff can’t see the plan. The database lists nothing for an account without one. */}
        {channelsEnabled && (paid || !admin) && <ComingUp key={activeLoc.id} locationId={activeLoc.id} timezone={activeLoc.timezone || 'UTC'} orders={orders} customers={customers} now={now} />}
        <section aria-labelledby="engagement-heading">
          <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 id="engagement-heading" className="text-lg font-semibold tracking-tight">Your results</h2><span className="text-sm text-ink-muted">Last 30 days</span></div>
          {/* One chain, the same guests: those asked in the period, then how many
              of them wrote to the owner or tapped Google. "Tapped Google" is the
              "clicked" event, which only a Google button records. */}
          <dl className="mt-5 grid grid-cols-3 gap-3 sm:gap-5">
            {([['Guests asked', summary.sent, null], ['Wrote to you', summary.replied, summary.sent], ['Tapped Google', summary.clicked, summary.sent]] as const).map(([label, count, of]) => <div key={label} className="border-l-2 border-line pl-3 sm:pl-4">
              <dt className="min-h-10 text-sm text-ink-muted sm:min-h-0">{label}</dt>
              <dd className="tnum mt-1 text-3xl font-semibold tracking-tight text-ink sm:text-4xl">{count.toLocaleString()}</dd>
              {of ? <dd className="tnum mt-1 text-xs text-ink-muted">{Math.round((count / of) * 100)}% of guests asked</dd> : null}
            </div>)}
          </dl>
          {outsideNumbers && <p className="mt-4 text-sm text-ink-muted">{outsideNumbers}</p>}
        </section>
        {summary.latestNotes.length > 0 && <section className="rounded-xl border border-line bg-card" aria-labelledby="latest-heading">
          <div className="flex items-baseline justify-between gap-3 border-b border-line px-5 py-4 sm:px-6"><h2 id="latest-heading" className="text-lg font-semibold tracking-tight">Latest from guests</h2><Link to="/inbox" className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline pointer-coarse:min-h-11">See all feedback<ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /></Link></div>
          <ul className="divide-y divide-line">{summary.latestNotes.map(note => <li key={note.id} className="px-5 py-4 sm:px-6">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {note.starRating ? <span className="text-sm tracking-wide text-amber-400" role="img" aria-label={`${note.starRating} out of 5 stars`}>{'★'.repeat(note.starRating)}<span className="text-line">{'★'.repeat(Math.max(0, 5 - note.starRating))}</span></span> : null}
              {note.isTest ? <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-ink-muted">Your test</span> : null}
              {!note.isRead && note.kind !== 'rating' ? <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">New</span> : null}
            </div>
            <p className="mt-1 line-clamp-2 text-sm text-ink">{note.feedbackText?.trim() ? `“${note.feedbackText.trim()}”` : `Rated your stay ${note.starRating} out of 5`}</p>
            <p className="mt-1 text-xs text-ink-muted">{note.writer} · {new Intl.DateTimeFormat('en-US', { timeZone: safeTimezone(activeLoc.timezone), month: 'short', day: 'numeric' }).format(new Date(note.createdAt))}</p>
          </li>)}</ul>
        </section>}
      </>}
    </div>
  );
}
