import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Dashboard from './Dashboard';
import { ToastProvider } from '../components/ui/Toast';
import { clearSetupReady, markSetupReady } from '../lib/setupFocus';
const fixture = vi.hoisted(() => ({ state: {} as any, role: 'admin', sendTest: vi.fn(), refreshPlan: vi.fn() }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => ({ ...fixture.state, sendTestReviewRequest: fixture.sendTest, refreshPlan: fixture.refreshPlan }) }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: fixture.role, session: { user: { email: 'owner@example.com' } } }) }));
vi.mock('../components/dashboard/ComingUp', () => ({ ComingUp: ({ locationId }: { locationId: string }) => <div>Coming up for {locationId}</div> }));
// The setup wizard saves the alerts choice through the client; nothing here calls it.
vi.mock('../integrations/supabase/client', () => ({ supabase: { rpc: vi.fn() } }));
const show = (path = '/dashboard') => render(<MemoryRouter initialEntries={[path]}><ToastProvider><Dashboard /></ToastProvider></MemoryRouter>);
beforeEach(() => {
  fixture.role = 'admin'; localStorage.clear(); clearSetupReady(); fixture.sendTest.mockReset().mockResolvedValue({ success: true }); fixture.refreshPlan.mockReset().mockResolvedValue(undefined);
  fixture.state = { activeLocationId: 'a', locations: [{ id: 'a', name: 'Main Location', timezone: 'UTC', googlePlaceUrl: '', onboardingComplete: false, preferredSendHour: 10, enableEmail: true, enableSms: false }], reviewRequests: [], orders: [], customers: [], feedbacks: [], messageEvents: [], subscriptionStatus: 'inactive', loading: false, dashboardLoading: false, dashboardError: false };
});
describe('overview account states', () => {
  it('refreshes the reporting window across midnight without a reload', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-17T23:59:30Z'));
    fixture.state.locations[0].onboardingComplete = true;
    fixture.state.orders = [{ id: 'stay', locationId: 'a', customerId: 'guest', status: 'completed' }];
    fixture.state.reviewRequests = [{ id: 'invite', orderId: 'stay', status: 'sent', sentAt: '2026-08-19T12:00:00Z' }];
    const view = show();
    try {
      expect(screen.getByText('Guests asked').nextElementSibling).toHaveTextContent('1');
      act(() => { vi.advanceTimersByTime(60_000); });
      expect(screen.getByText('Guests asked').nextElementSibling).toHaveTextContent('0');
    } finally { view.unmount(); vi.useRealTimers(); }
  });
  it('focuses first use on setup without empty reporting or checkout prompts', () => {
    show(); expect(screen.getByRole('heading', { level: 1, name: 'What do guests call your place?' })).toBeVisible();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByLabelText('Property name')).toBeVisible();
    expect(screen.queryByText('Your results')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Subscribe' })).not.toBeInTheDocument();
    // The last setup step says when a plan is needed.
    expect(screen.queryByText(/Automatic sending requires/)).not.toBeInTheDocument();
  });
  it('asks an administrator for a property photo until there is one', () => {
    fixture.state.locations[0].onboardingComplete = true;
    const view = show();
    expect(screen.getByRole('link', { name: 'Add a photo' })).toHaveAttribute('href', '/settings?tab=locations');
    view.unmount();
    fixture.state.locations[0].photoPath = 'a/house.jpg';
    show();
    expect(screen.queryByRole('link', { name: 'Add a photo' })).not.toBeInTheDocument();
  });
  it('guides an administrator through getting started once setup is done', () => {
    fixture.state.locations[0].onboardingComplete = true;
    fixture.state.locations[0].googlePlaceUrl = 'https://g.page/r/example/review'; show();
    // Only what a first message needs is counted; the rest can wait.
    const next = screen.getByRole('region', { name: 'Two steps until guests hear from you' });
    expect(within(next).getByRole('link', { name: 'Add a booking' })).toHaveAttribute('href', '/import');
    expect(within(next).getByRole('link', { name: 'Start trial' })).toBeVisible();
    expect(within(next).queryByRole('button', { name: 'Email me a test' })).not.toBeInTheDocument();
    const later = screen.getByRole('region', { name: 'When you have a minute' });
    expect(within(later).getByRole('button', { name: 'Email me a test' })).toBeVisible();
    // The panel says what is missing, so the line above doesn't.
    expect(screen.queryByText(/Needs an active plan/)).not.toBeInTheDocument();
    // One place to subscribe: the list's last step, not a second prompt below it.
    expect(screen.getAllByText('Start your free trial')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Start trial' })).toHaveAttribute('href', '/settings?tab=billing');
    expect(screen.queryByRole('button', { name: 'Subscribe' })).not.toBeInTheDocument();
    expect(screen.queryByText('Ready for automated invites?')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Add link' })).not.toBeInTheDocument();
    // The list replaces the separate photo prompt and first-guests card.
    expect(screen.queryByRole('heading', { name: 'Needs your attention' })).not.toBeInTheDocument();
    expect(screen.queryByText('Start with your first guests')).not.toBeInTheDocument();
    expect(screen.queryByText('Your results')).not.toBeInTheDocument();
  });
  it('asks a new host for one thing, and puts the panel away once guests hear from them', () => {
    fixture.state.locations[0].onboardingComplete = true; fixture.state.subscriptionStatus = 'trialing';
    const view = show();
    const next = screen.getByRole('region', { name: 'One step until guests hear from you' });
    expect(within(next).getByText('Add your first booking')).toBeVisible();
    expect(screen.queryByText(/Start your free trial|Start trial/)).not.toBeInTheDocument();
    view.unmount();
    fixture.state.orders = [{ id: 'stay', locationId: 'a', customerId: 'guest', status: 'pending', checkoutDate: '2027-01-02' }];
    show();
    expect(screen.queryByRole('region', { name: /until guests hear from you/ })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'When you have a minute' })).toBeVisible();
  });
  it('promises a host with only Airbnb guests no messages, and sells them no plan', () => {
    Object.assign(fixture.state.locations[0], { onboardingComplete: true, bookingSites: ['airbnb'] }); show();
    const next = screen.getByRole('region', { name: 'One step left' });
    expect(within(next).getByRole('link', { name: 'Add a booking' })).toBeVisible();
    expect(screen.queryByText(/free trial|Start trial|Needs an active plan/)).not.toBeInTheDocument();
    expect(screen.queryByRole('figure', { name: 'What each guest gets, and when' })).not.toBeInTheDocument();
  });
  it('shows a new host what each guest will get', () => {
    fixture.state.locations[0].onboardingComplete = true; show();
    const messages = screen.getByRole('figure', { name: 'What each guest gets, and when' });
    expect(within(messages).getByText('Checkout day')).toBeVisible();
    expect(within(messages).getAllByText('Main Location').length).toBeGreaterThan(1);
  });
  it('says when the account has reached a sending limit, and nothing before that', () => {
    fixture.state.locations[0].onboardingComplete = true;
    const limits = { emailsToday: 29, emailsPerDay: 30, textsToday: 0, textsPerDay: 0, textsThisMonth: 0, textsPerMonth: 0 };
    fixture.state = { ...fixture.state, subscriptionStatus: 'trialing', sendingLimits: limits };
    const view = show();
    expect(screen.queryByText('You’ve reached your email limit')).not.toBeInTheDocument();
    view.unmount();
    fixture.state.sendingLimits = { ...limits, emailsToday: 30 };
    show();
    expect(screen.getByText('You’ve reached your email limit')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Ask for more' })).toHaveAttribute('href', expect.stringMatching(/^mailto:/));
  });
  it('emails the owner a test from the list', async () => {
    fixture.state.locations[0].onboardingComplete = true; show();
    fireEvent.click(screen.getByRole('button', { name: 'Email me a test' }));
    expect(await screen.findByText(/Test sent to owner@example\.com/)).toBeVisible();
    expect(fixture.sendTest).toHaveBeenCalledTimes(1);
  });
  it('keeps the getting-started list from staff', () => {
    fixture.role = 'staff'; fixture.state.locations[0].onboardingComplete = true; show();
    expect(screen.queryByRole('region', { name: /until guests hear from you|When you have a minute/ })).not.toBeInTheDocument();
  });
  it('keeps unread guest feedback visible during unfinished setup', () => {
    fixture.state.feedbacks = [{ id: 'f', locationId: 'a', kind: 'recovery', isRead: false, createdAt: new Date().toISOString() }]; show();
    expect(screen.getByText('1 unread guest message')).toBeVisible();
    expect(screen.getByLabelText('Property name')).toBeVisible();
  });
  it('does not turn unloaded feedback into a reassuring zero', () => {
    fixture.state.dashboardLoading = true; show();
    expect(screen.getByRole('status')).toHaveTextContent('Loading your overview');
    expect(screen.queryByText('No unread guest messages')).not.toBeInTheDocument();
  });
  it('offers retry when a required query fails', () => {
    fixture.state.dashboardError = true; show();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(screen.queryByLabelText('Property name')).not.toBeInTheDocument();
  });
  it('keeps admin billing actions out of staff views', () => {
    fixture.role = 'staff'; fixture.state.locations[0].onboardingComplete = true;
    fixture.state.locations[0].enableEmail = false; show();
    expect(screen.queryByRole('button', { name: 'Subscribe' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Update review link' })).not.toBeInTheDocument();
    expect(screen.getByText('Ask your administrator')).toBeVisible();
  });
});

describe('overview once guests are going through', () => {
  const live = () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-09T12:00:00Z'));
    Object.assign(fixture.state.locations[0], { onboardingComplete: true, timezone: 'Europe/Stockholm', photoPath: 'a/house.jpg', googlePlaceUrl: 'https://search.google.com/local/writereview?placeid=ChIJx' });
    fixture.state.subscriptionStatus = 'active';
    fixture.state.orders = [{ id: 'stay', locationId: 'a', customerId: 'guest', status: 'completed' }, { id: 'later', locationId: 'a', customerId: 'guest', status: 'completed' }];
    fixture.state.reviewRequests = [
      { id: 'invite', orderId: 'stay', status: 'private_feedback', sentAt: '2026-12-08T09:00:00Z' },
      { id: 'queued', orderId: 'later', status: 'pending' },
    ];
    fixture.state.messageEvents = [{ requestId: 'invite', eventType: 'clicked', createdAt: '2026-12-08T10:00:00Z' }];
    fixture.state.customers = [{ id: 'guest', email: 'guest@example.com' }];
    fixture.state.feedbacks = [{ id: 'f', locationId: 'a', requestId: 'invite', kind: 'rating', starRating: 5, isRead: true, createdAt: '2026-12-08T09:30:00Z' }];
  };
  afterEach(() => { vi.useRealTimers(); });

  it('shows the three results in plain words', () => {
    live(); show();
    expect(screen.getByText('Guests asked').nextElementSibling).toHaveTextContent('1');
    expect(screen.getByText('Tapped Google').nextElementSibling).toHaveTextContent('1');
    expect(screen.getByText('Wrote to you').nextElementSibling).toHaveTextContent('1');
    expect(screen.getAllByText('100% of guests asked')).toHaveLength(2);
    expect(screen.queryByText('Invites clicked')).not.toBeInTheDocument();
    expect(screen.queryByText(/^Also /)).not.toBeInTheDocument();
  });

  it('counts notes that are not replies to an ask on their own line', () => {
    live(); fixture.state.feedbacks.push({ id: 'qr', locationId: 'a', requestId: null, kind: 'complaint', feedbackText: 'Wifi password?', isRead: true, createdAt: '2026-12-09T08:00:00Z' });
    show();
    expect(screen.getByText('Wrote to you').nextElementSibling).toHaveTextContent('1');
    expect(screen.getByText('Also 1 message from your help page.')).toBeVisible();
  });

  it('says where each note outside the numbers came from', () => {
    live(); fixture.state.reviewRequests.push({ id: 'old', orderId: 'later', status: 'sent', sentAt: '2026-10-01T09:00:00Z' });
    fixture.state.feedbacks.push(
      { id: 'qr', locationId: 'a', requestId: null, kind: 'complaint', feedbackText: 'Wifi?', isRead: true, createdAt: '2026-12-09T08:00:00Z' },
      { id: 'late', locationId: 'a', requestId: 'old', kind: 'rating', starRating: 4, isRead: true, createdAt: '2026-12-09T09:00:00Z' },
      { id: 'late2', locationId: 'a', requestId: 'old', kind: 'recovery', feedbackText: 'Thanks', isRead: true, createdAt: '2026-12-09T10:00:00Z' });
    show();
    expect(screen.getByText('Also 1 message from your help page, and 2 from guests asked before these 30 days.')).toBeVisible();
  });

  it('marks the owner’s own test reply, and leaves it out of the numbers', () => {
    live(); fixture.state.feedbacks = [];
    fixture.state.orders.push({ id: 'test', locationId: 'a', customerId: 'guest', status: 'completed', source: 'reviewsail_test' });
    fixture.state.reviewRequests.push({ id: 'test-ask', orderId: 'test', status: 'sent', sentAt: '2026-12-09T07:00:00Z' });
    fixture.state.feedbacks.push({ id: 'mine', locationId: 'a', requestId: 'test-ask', kind: 'rating', starRating: 5, isRead: true, createdAt: '2026-12-09T08:00:00Z' });
    show();
    expect(screen.getByText('Your test')).toBeVisible();
    expect(screen.queryByText(/^Also /)).not.toBeInTheDocument();
    expect(screen.getByText('Wrote to you').nextElementSibling).toHaveTextContent('0');
  });

  it('shows what is coming up while sending is on and paid for', () => {
    live(); const view = show();
    expect(screen.getByText('Coming up for a')).toBeVisible();
    view.unmount();
    fixture.state.locations[0].enableEmail = false; show();
    expect(screen.queryByText('Coming up for a')).not.toBeInTheDocument();
  });

  it('shows staff what is coming up, though they can’t see the plan', () => {
    live(); fixture.role = 'staff'; fixture.state.subscriptionStatus = 'inactive';
    const view = show();
    expect(screen.getByText('Coming up for a')).toBeVisible();
    view.unmount();
    // An administrator without a plan is told sending is paused instead.
    fixture.role = 'admin'; show();
    expect(screen.queryByText('Coming up for a')).not.toBeInTheDocument();
  });

  it('asks a host whose payment failed to fix it, never to start a trial', () => {
    live(); fixture.state.subscriptionStatus = 'past_due'; show();
    expect(screen.getByText('Update your payment')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Update payment' })).toHaveAttribute('href', '/settings?tab=billing');
    expect(screen.queryByText(/free trial|Start trial/)).not.toBeInTheDocument();
  });

  it('shows the latest guest notes with a way to all feedback', () => {
    live(); fixture.state.feedbacks.push({ id: 'note', locationId: 'a', requestId: 'invite', guestName: 'Anna', kind: 'complaint', feedbackText: 'The sauna was cold.', isRead: false, createdAt: '2026-12-09T08:00:00Z' });
    show();
    expect(screen.getByRole('heading', { name: 'Latest from guests' })).toBeVisible();
    expect(screen.getByText('“The sauna was cold.”')).toBeVisible();
    expect(screen.getByText(/^Anna ·/)).toBeVisible();
    expect(screen.getByText('Rated your stay 5 out of 5')).toBeVisible();
    expect(screen.getByRole('link', { name: 'See all feedback' })).toHaveAttribute('href', '/inbox');
    expect(screen.queryByText('Recent invites')).not.toBeInTheDocument();
  });

  it('says in one short line that sending is on and when', () => {
    live(); show();
    expect(screen.getByText('Sending on · from 10 am, Stockholm time')).toBeVisible();
  });

  it('says plainly when sending is paused', () => {
    live(); fixture.state.locations[0].enableEmail = false; show();
    expect(screen.getByText('Sending paused · Email and text messages are off')).toBeVisible();
  });

  it('leaves out what does not need the owner', () => {
    live(); show();
    expect(screen.queryByText('Share guest help link')).not.toBeInTheDocument();
    expect(screen.queryByText(/queued/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/View analytics/)).not.toBeInTheDocument();
    expect(screen.queryByText('What these numbers mean')).not.toBeInTheDocument();
    expect(screen.queryByText('No unread guest messages')).not.toBeInTheDocument();
    expect(screen.queryByText('Needs your attention')).not.toBeInTheDocument();
  });

  it('shows Needs your attention only when something does', () => {
    live(); fixture.state.feedbacks.push({ id: 'g', locationId: 'a', kind: 'complaint', isRead: false, createdAt: '2026-12-09T08:00:00Z' });
    show();
    expect(screen.getByRole('heading', { name: 'Needs your attention' })).toBeVisible();
    expect(screen.queryByText('Current')).not.toBeInTheDocument();
  });

  it('reminds an administrator in the last 3 days of a free trial without a card', () => {
    live();
    // Local times, so the days left hold in any time zone the suite runs in.
    vi.setSystemTime(new Date(2026, 11, 9, 12));
    const at = (day: number) => new Date(2026, 11, day, 12).toISOString();
    Object.assign(fixture.state, { subscriptionStatus: 'trialing', currentPeriodEnd: at(11), cancelAtPeriodEnd: false, cardOnFile: false });
    const view = show();
    expect(screen.getByText('Your free trial ends in 2 days')).toBeVisible();
    expect(screen.getByText('Add a card so guests keep getting their messages.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Add a card' })).toHaveAttribute('href', '/settings?tab=billing');
    view.unmount();
    // Not once a card is saved, not earlier in the trial, and not for staff.
    fixture.state.cardOnFile = true;
    show().unmount();
    expect(screen.queryByText(/Your free trial ends/)).not.toBeInTheDocument();
    Object.assign(fixture.state, { cardOnFile: null, currentPeriodEnd: at(20) });
    show().unmount();
    expect(screen.queryByText(/Your free trial ends/)).not.toBeInTheDocument();
    Object.assign(fixture.state, { currentPeriodEnd: at(9) });
    fixture.role = 'staff';
    show();
    expect(screen.queryByText(/Your free trial ends/)).not.toBeInTheDocument();
  });

  it('counts the free trial down in a small line, for administrators', () => {
    live();
    vi.setSystemTime(new Date(2026, 11, 9, 12));
    const at = (day: number) => new Date(2026, 11, day, 12).toISOString();
    const trialLine = (changes: object, role = 'admin') => {
      Object.assign(fixture.state, { subscriptionStatus: 'trialing', currentPeriodEnd: at(23), ...changes }); fixture.role = role;
      const view = show(); const line = screen.queryByRole('link', { name: /^Free trial/ });
      const found = line && [line.textContent, line.getAttribute('href')];
      view.unmount(); return found;
    };
    expect(trialLine({})).toEqual(['Free trial: 14 days left', '/settings?tab=billing']);
    expect(trialLine({ currentPeriodEnd: at(10) })![0]).toBe('Free trial: 1 day left');
    expect(trialLine({ currentPeriodEnd: at(9) })![0]).toBe('Free trial: last day');
    expect(trialLine({ subscriptionStatus: 'active' })).toBeNull();
    expect(trialLine({}, 'staff')).toBeNull();
  });

  it('says when the free trial has ended, and how to carry on', () => {
    live(); Object.assign(fixture.state, { subscriptionStatus: 'canceled', hasStripePlan: false }); show();
    const next = screen.getByRole('region', { name: 'One step until guests hear from you' });
    expect(within(next).getByText('Start your plan')).toBeVisible();
    expect(within(next).getByText('Your free trial has ended. $15 a month, all your properties included.')).toBeVisible();
    expect(within(next).getByRole('link', { name: 'Start plan' })).toHaveAttribute('href', '/settings?tab=billing');
  });

  it("says a trial's last day is today", () => {
    live();
    vi.setSystemTime(new Date(2026, 11, 9, 12));
    Object.assign(fixture.state, { subscriptionStatus: 'trialing', currentPeriodEnd: new Date(2026, 11, 9, 23).toISOString(), cardOnFile: null });
    show();
    expect(screen.getByText('Your free trial ends today')).toBeVisible();
  });

  it('names a guest with no contact details in plain words', () => {
    live(); fixture.state.customers = [{ id: 'guest' }]; show();
    expect(screen.getByText('1 guest has no email or phone yet')).toBeVisible();
    expect(screen.queryByText(/queued/i)).not.toBeInTheDocument();
  });
});

describe('getting started, once everything is done', () => {
  it('goes away', () => {
    Object.assign(fixture.state.locations[0], { onboardingComplete: true, photoPath: 'a/house.jpg', googlePlaceUrl: 'https://g.page/r/example/review', bookingComReady: true });
    fixture.state.subscriptionStatus = 'active';
    fixture.state.orders = [{ id: 'test', locationId: 'a', customerId: 'guest', status: 'completed', source: 'reviewsail_test' }, { id: 'stay', locationId: 'a', customerId: 'guest', status: 'completed', source: 'csv' }];
    show();
    expect(screen.queryByRole('region', { name: /until guests hear from you|When you have a minute/ })).not.toBeInTheDocument();
  });
});

describe('setup headings', () => {
  it('goes straight to the first question for a property being added too', () => {
    fixture.state.locations.push({ ...fixture.state.locations[0], id: 'b', name: 'Sea View', onboardingComplete: true }); show();
    expect(screen.getAllByRole('heading', { level: 1 }).map(heading => heading.textContent)).toEqual(['What do guests call your place?']);
  });
  it('doesn’t give staff steps they can’t take', () => {
    fixture.role = 'staff'; show();
    expect(screen.getByRole('heading', { name: 'Overview' })).toBeVisible();
    expect(screen.queryByLabelText('Property name')).not.toBeInTheDocument();
  });
});

describe('the ready screen', () => {
  const finished = (status = 'inactive', changes = {}) => {
    fixture.state.subscriptionStatus = status;
    fixture.state.locations[0] = { ...fixture.state.locations[0], name: 'Harbour Inn', onboardingComplete: true, ...changes };
    markSetupReady('a');
  };
  it('says the trial has started, only once it has', () => {
    finished('trialing'); show('/dashboard?checkout_success=true');
    expect(screen.getByRole('heading', { level: 1, name: 'Harbour Inn is ready' })).toBeVisible();
    expect(screen.getByText('Your free trial has started. Add your next booking, and ReviewSail writes to that guest at the right time.')).toBeVisible();
    // Said once, and nothing else competes with the next step.
    expect(screen.queryByText('You can see the details in Settings, under Billing.')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /until guests hear from you/ })).not.toBeInTheDocument();
  });
  it('waits for the plan after checkout instead of saying there is none', () => {
    finished(); show('/dashboard?checkout_success=true');
    expect(screen.getByRole('heading', { level: 1, name: 'Harbour Inn is saved' })).toBeVisible();
    expect(screen.getByText('Confirming your plan. This can take a minute. You can add bookings meanwhile.')).toBeVisible();
    expect(screen.queryByText(/until you start your free trial/)).not.toBeInTheDocument();
  });
  it.each([
    ['inactive', 'Nothing goes to guests until you start your free trial. You can add bookings now and start it when you’re ready.'],
    ['canceled', 'Nothing goes to guests until you restart your plan. You can add bookings now.'],
    ['past_due', 'Nothing goes to guests until your payment is fixed. You can add bookings now.'],
  ])('doesn’t promise messages without a plan (%s)', (status, words) => {
    fixture.state.hasStripePlan = true; finished(status); show();
    expect(screen.getByRole('heading', { level: 1, name: 'Harbour Inn is saved' })).toBeVisible();
    expect(screen.getByText(words)).toBeVisible();
  });
  it('asks a host whose free trial ended to start the plan', () => {
    fixture.state.hasStripePlan = false; finished('canceled'); show();
    expect(screen.getByText('Your free trial has ended. Nothing goes to guests until you start your plan. You can add bookings now.')).toBeVisible();
  });
  it('doesn’t call a paid plan a trial', () => {
    finished('active'); show();
    expect(screen.getByText('Add your next booking, and ReviewSail writes to that guest at the right time.')).toBeVisible();
    expect(screen.queryByText(/trial/)).not.toBeInTheDocument();
  });
  it('promises no messages to a host whose guests all book on Airbnb', () => {
    finished('inactive', { bookingSites: ['airbnb'] }); show();
    expect(screen.getByText('Your Airbnb stays are kept here for your records. ReviewSail sends no messages to Airbnb guests.')).toBeVisible();
  });
  it('offers the things that can wait, and inviting someone only with a plan', () => {
    finished('trialing'); const view = show();
    expect(screen.getByRole('link', { name: /Add a photo/ })).toHaveAttribute('href', '/settings?tab=locations');
    expect(screen.getByRole('link', { name: /Print your QR code/ })).toHaveAttribute('href', '/settings?tab=locations');
    expect(screen.getByRole('link', { name: /Invite someone/ })).toHaveAttribute('href', '/settings?tab=team');
    view.unmount();
    finished('inactive', { photoPath: 'a/house.jpg' }); show();
    expect(screen.queryByRole('link', { name: /Invite someone/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Add a photo/ })).not.toBeInTheDocument();
  });
  it('is over once the host goes on to add a booking', () => {
    finished('trialing'); const view = show();
    fireEvent.click(screen.getByRole('link', { name: 'Add my first booking' }));
    view.unmount(); show();
    expect(screen.getByRole('region', { name: 'One step until guests hear from you' })).toBeVisible();
  });
});

describe('coming back from checkout', () => {
  const back = '/dashboard?checkout_success=true';
  beforeEach(() => { fixture.state.locations[0].onboardingComplete = true; });
  afterEach(() => { vi.useRealTimers(); });

  it('confirms a card added during the free trial', () => {
    fixture.state.subscriptionStatus = 'trialing'; show(back);
    expect(screen.getByText('Your card is saved')).toBeVisible();
    expect(screen.getByText('Your plan carries on when the free trial ends.')).toBeVisible();
    expect(fixture.refreshPlan).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Dismiss/ }));
    expect(screen.queryByText('Your card is saved')).not.toBeInTheDocument();
  });
  it('confirms a restarted plan without calling it a trial', () => {
    fixture.state.subscriptionStatus = 'active'; show(back);
    expect(screen.getByText('Your plan is on')).toBeVisible();
    expect(screen.queryByText(/free trial/)).not.toBeInTheDocument();
  });
  it('checks until the plan shows up, and doesn’t claim it early', async () => {
    vi.useFakeTimers(); const view = show(back);
    expect(screen.getByText('Confirming your plan…')).toBeVisible();
    expect(screen.queryByText(/Needs an active plan/)).not.toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    expect(fixture.refreshPlan).toHaveBeenCalledTimes(1);
    fixture.state.subscriptionStatus = 'active';
    view.rerender(<MemoryRouter initialEntries={[back]}><ToastProvider><Dashboard /></ToastProvider></MemoryRouter>);
    expect(screen.getByText('Your plan is on')).toBeVisible();
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(fixture.refreshPlan).toHaveBeenCalledTimes(1);
  });
  it('stops checking after a while and says what to do', async () => {
    vi.useFakeTimers(); show(back);
    // Each check is scheduled once the one before has been shown.
    for (let i = 0; i < 40; i += 1) await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    expect(fixture.refreshPlan).toHaveBeenCalledTimes(10);
    expect(screen.getByText('We can’t see your plan yet')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Start trial' })).toBeVisible();
    expect(screen.queryByText(/Sending on/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(screen.getByText('Confirming your plan…')).toBeVisible();
  });
  it('says nothing about a plan on an ordinary visit, or to staff', () => {
    const view = show();
    expect(screen.queryByText('Confirming your plan…')).not.toBeInTheDocument();
    view.unmount(); fixture.role = 'staff'; show(back);
    expect(screen.queryByText('Confirming your plan…')).not.toBeInTheDocument();
  });
});
