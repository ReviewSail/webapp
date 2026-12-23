import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import type { Location, SubscriptionStatus } from '../../context/ReviewSailContext';
import { onlyAirbnb, takesSite } from '../../lib/bookingSites';
import { hasPlan } from '../../lib/plan';
import { clearSetupReady } from '../../lib/setupFocus';

/** Shown once, right after setup: what happens now, one next step, and what can wait. */
export function SetupReady({ location, status, hadPlan, confirmingPlan }: {
  location: Location; status: SubscriptionStatus;
  /** False when only the free trial came before. */
  hadPlan: boolean;
  /** Back from checkout, and the plan hasn't shown up here yet. */
  confirmingPlan: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const paid = hasPlan(status);
  const words = onlyAirbnb(location.bookingSites) ? 'Your Airbnb stays are kept here for your records. ReviewSail sends no messages to Airbnb guests.'
    : paid ? `${status === 'trialing' ? 'Your free trial has started. ' : ''}Add your next booking, and ReviewSail writes to that guest at the right time.`
    : confirmingPlan ? 'Confirming your plan. This can take a minute. You can add bookings meanwhile.'
    : status === 'canceled' ? `${hadPlan ? '' : 'Your free trial has ended. '}Nothing goes to guests until you ${hadPlan ? 'restart' : 'start'} your plan. You can add bookings now.`
    : status === 'past_due' ? 'Nothing goes to guests until your payment is fixed. You can add bookings now.'
    : 'Nothing goes to guests until you start your free trial. You can add bookings now and start it when you’re ready.';
  const later = [
    ...(!location.photoPath ? [['Add a photo', 'Guests see it on their page and in their emails.', '/settings?tab=locations']] : []),
    ['Print your QR code', takesSite(location.bookingSites, 'airbnb')
      ? 'For guests who booked on Airbnb or lost the message.' : 'For guests who lost the message.', '/settings?tab=locations'],
    // The server refuses invitations without a plan.
    ...(paid ? [['Invite someone', 'Share the inbox with whoever helps you.', '/settings?tab=team']] : []),
  ];
  return (
    <div className="mx-auto w-full max-w-[820px] space-y-7 py-2 sm:py-6">
      <section className="rounded-[20px] bg-[#00306b] p-6 text-white sm:p-9">
        <h1 ref={heading} tabIndex={-1} className="break-words text-3xl font-bold leading-[1.1] tracking-[-0.02em] outline-none sm:text-[38px]">
          {location.name} is {paid ? 'ready' : 'saved'}
        </h1>
        <p role="status" className="mt-3 text-lg leading-normal text-[#d5e6f5]">{words}</p>
        <Link to="/import" onClick={clearSetupReady}
          className="mt-6 inline-flex h-[52px] items-center rounded-[10px] bg-white px-6 text-[17px] font-bold text-[#00306b] transition-colors hover:bg-[#d5e6f5] focus-visible:ring-offset-[#00306b] max-sm:w-full max-sm:justify-center">
          Add my first booking
        </Link>
      </section>
      <section aria-labelledby="setup-later-heading">
        <h2 id="setup-later-heading" className="text-xl font-semibold tracking-tight">When you have a minute</h2>
        <ul className="mt-3 grid gap-3.5 sm:grid-cols-[repeat(auto-fit,minmax(220px,1fr))]">
          {later.map(([title, why, to]) => <li key={title}>
            <Link to={to} onClick={clearSetupReady} className="block h-full rounded-[14px] border border-line bg-card p-5 transition-colors hover:border-brand-300">
              <span className="block text-base font-semibold text-ink">{title}</span>
              <span className="mt-1 block text-[15px] leading-normal text-ink-muted">{why}</span>
            </Link>
          </li>)}
        </ul>
      </section>
    </div>
  );
}
