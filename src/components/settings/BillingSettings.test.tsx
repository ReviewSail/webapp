import { cleanup, fireEvent, render as renderUi, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BillingSettings } from './BillingSettings';

const mock = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  subscribe: vi.fn(),
  startTrial: vi.fn(),
  openBillingPortal: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock('../../context/ReviewSailContext', () => ({
  useReviewSail: () => ({ ...mock.state, subscribe: mock.subscribe, startTrial: mock.startTrial, openBillingPortal: mock.openBillingPortal }),
}));
vi.mock('../ui/Toast', () => ({ useToast: () => ({ toast: { error: mock.toastError, info: mock.toastInfo, success: mock.toastSuccess } }) }));

const Where = () => <p>At {useLocation().pathname}</p>;
const render = (ui: ReactElement) => renderUi(<MemoryRouter>{ui}<Where /></MemoryRouter>);

// Local times, so day counts hold in any time zone the suite runs in.
const at = (month: number, day: number, year = 2026) => new Date(year, month - 1, day, 12).toISOString();
const stay = (id: string, checkout: string, extra: Record<string, unknown> = {}) =>
  ({ id, customerId: 'c', locationId: 'g', checkoutDate: `${checkout}T00:00:00Z`, status: 'pending', ...extra });

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 16, 9));
});
afterAll(() => vi.useRealTimers());

beforeEach(() => {
  mock.state = {
    subscriptionStatus: 'inactive',
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    hasStripePlan: true,
    cardOnFile: null,
    loading: false,
    locations: [{ id: 'g', name: 'Gransäng', onboardingComplete: true }],
    orders: [
      stay('past', '2026-12-10'),
      stay('soon', '2026-12-20'),
      stay('after-1', '2026-12-27'),
      stay('after-2', '2027-01-03'),
      stay('cancelled', '2026-12-28', { status: 'cancelled' }),
      stay('test', '2026-12-28', { source: 'reviewsail_test' }),
    ],
  };
  mock.subscribe.mockReset().mockResolvedValue({ success: false, error: 'Checkout is busy. Try again.' });
  mock.openBillingPortal.mockReset().mockResolvedValue({ success: false, error: 'Portal is busy. Try again.' });
  mock.startTrial.mockReset().mockResolvedValue({ success: false, error: 'That didn’t work. Try again.' });
  mock.toastSuccess.mockReset();
  mock.toastError.mockReset();
  mock.toastInfo.mockReset();
});
afterEach(cleanup);

const heading = () => screen.getAllByRole('heading', { level: 2 })[0];
const page = () => document.body.textContent ?? '';
/** The price beside the plan, as "when: what". */
const price = () => screen.getAllByRole('term').map(term => `${term.textContent}: ${term.nextElementSibling?.textContent}`);

describe('Billing before a plan', () => {
  it('leads with the outcome, the benefits, the price once and one way to start: the free trial', async () => {
    render(<BillingSettings />);
    expect(heading()).toHaveTextContent('More Google reviews, without messaging every guest yourself');
    expect(screen.getAllByRole('listitem')).toHaveLength(4);
    expect(screen.getByText('Co-hosts and cleaners get their own sign-in.')).toBeInTheDocument();
    expect(price()).toEqual(['First 14 days: $0', 'After that: $15 a month']);
    expect(page().match(/\$15/g)).toHaveLength(1);
    expect(page()).not.toMatch(/Premium Pro/);
    expect(screen.getByText('No card needed. Cancel anytime.')).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Start your 14-day free trial' }));
    await waitFor(() => expect(mock.toastError).toHaveBeenCalledWith('That didn’t work. Try again.'));
    mock.startTrial.mockResolvedValue({ success: true });
    fireEvent.click(screen.getByRole('button', { name: 'Start your 14-day free trial' }));
    await waitFor(() => expect(mock.toastSuccess).toHaveBeenCalledWith('Your free trial has started.'));
    // The trial never goes through a payment page.
    expect(mock.subscribe).not.toHaveBeenCalled();
    expect(mock.openBillingPortal).not.toHaveBeenCalled();
  });

  it('sends a host who hasn’t finished setting up there: that starts the trial', () => {
    mock.state.locations = [{ id: 'g', name: 'Gransäng', onboardingComplete: false }];
    render(<BillingSettings />);
    expect(screen.getByText('Your 14-day free trial starts by itself then. No card needed.')).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Finish setting up' }));
    expect(screen.getByText('At /dashboard')).toBeInTheDocument();
    expect(mock.startTrial).not.toHaveBeenCalled();
  });

  it("says what's waiting for the host's own upcoming stays, leaving out cancelled ones and tests", () => {
    render(<BillingSettings />);
    expect(screen.getByText('Gransäng has 3 upcoming stays.')).toBeInTheDocument();
    expect(screen.getByText(/Nothing goes to these guests until your trial starts/)).toBeInTheDocument();
  });

  it('counts properties instead of naming one, and says nothing without upcoming stays', () => {
    mock.state.locations = [{ id: 'g', name: 'Gransäng', onboardingComplete: true }, { id: 'h', name: 'Harbour Inn' }];
    (mock.state.orders as unknown[]).push(stay('harbour', '2026-12-22', { locationId: 'h' }));
    const view = render(<BillingSettings />);
    expect(screen.getByText('4 upcoming stays across 2 properties.')).toBeInTheDocument();
    view.unmount();
    mock.state.orders = [stay('past', '2026-12-10')];
    render(<BillingSettings />);
    expect(screen.queryByText(/upcoming stay/)).not.toBeInTheDocument();
  });

  it("doesn't pitch the trial while the account is still loading", () => {
    mock.state.loading = true;
    render(<BillingSettings />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading billing…');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('Billing during the free trial', () => {
  beforeEach(() => {
    mock.state.subscriptionStatus = 'trialing';
    mock.state.currentPeriodEnd = at(12, 25);
  });

  it('counts the days left and asks for a card, saying what stops without one', async () => {
    mock.state.cardOnFile = false;
    render(<BillingSettings />);
    expect(heading()).toHaveTextContent('9 days left of your free trial');
    expect(screen.getByText('Ends Friday, December 25')).toBeInTheDocument();
    expect(page()).toContain('Add a card so your guests keep getting their messages. Without one, they stop on Dec 25. 2 stays at Gransäng check out after that.');
    expect(price()).toEqual(['Today: $0', 'From Dec 25: $15 a month']);
    expect(screen.getByText('You pay nothing today. Cancel anytime.')).toBeInTheDocument();
    expect(page()).not.toMatch(/Renews|Active/);

    fireEvent.click(screen.getByRole('button', { name: 'Add a card' }));
    await waitFor(() => expect(mock.openBillingPortal).toHaveBeenCalledWith({ addCard: true }));
    expect(mock.toastError).toHaveBeenCalledWith('Portal is busy. Try again.');
  });

  it('takes the card at checkout while the trial has nothing at Stripe', async () => {
    Object.assign(mock.state, { hasStripePlan: false, cardOnFile: false });
    render(<BillingSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a card' }));
    await waitFor(() => expect(mock.subscribe).toHaveBeenCalledOnce());
    expect(mock.openBillingPortal).not.toHaveBeenCalled();
  });

  it("asks for a card when it can't tell whether one is saved", () => {
    mock.state.cardOnFile = null;
    render(<BillingSettings />);
    expect(screen.getByRole('button', { name: 'Add a card' })).toBeInTheDocument();
  });

  it('says so on the last day', () => {
    mock.state.currentPeriodEnd = at(12, 16);
    mock.state.orders = [stay('one', '2026-12-17')];
    render(<BillingSettings />);
    expect(heading()).toHaveTextContent('Last day of your free trial');
    expect(page()).toContain('Without one, they stop today. 1 stay at Gransäng checks out after that.');
    // Stripe gives whole days, so a card added now is first charged tomorrow.
    expect(price()).toEqual(['Today: $0', 'From tomorrow: $15 a month']);
    cleanup();
    Object.assign(mock.state, { cardOnFile: true });
    render(<BillingSettings />);
    expect(price()).toEqual(['From today: $15 a month']);
  });

  it('gives the end on the property’s calendar, like the reminder email', () => {
    Object.assign(mock.state, { currentPeriodEnd: '2026-12-26T23:15:00Z', locations: [{ id: 'g', name: 'Gransäng', onboardingComplete: true, timezone: 'Europe/Stockholm' }] });
    render(<BillingSettings />);
    expect(screen.getByText('Ends Sunday, December 27')).toBeInTheDocument();
  });

  it('goes quiet once a card is saved', async () => {
    mock.state.cardOnFile = true;
    render(<BillingSettings />);
    expect(heading()).toHaveTextContent('9 days left of your free trial');
    expect(screen.getByText('Your card is saved. Your plan carries on by itself on Dec 25.')).toBeInTheDocument();
    expect(price()).toEqual(['Today: $0', 'From Dec 25: $15 a month']);
    expect(screen.queryByRole('button', { name: 'Add a card' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Manage billing' }));
    await waitFor(() => expect(mock.openBillingPortal).toHaveBeenCalledWith(undefined));
  });

  it('offers to keep a trial the host cancelled', async () => {
    mock.state.cancelAtPeriodEnd = true;
    render(<BillingSettings />);
    expect(heading()).toHaveTextContent('Your free trial ends Dec 25');
    expect(screen.getByText(/You cancelled it, so messages stop then/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep my plan' }));
    await waitFor(() => expect(mock.openBillingPortal).toHaveBeenCalledWith(undefined));
  });
});

describe('Billing on the paid plan', () => {
  it('shows an active plan with its next payment and one way to manage it', async () => {
    mock.state.subscriptionStatus = 'active';
    mock.state.currentPeriodEnd = at(1, 25, 2027);
    render(<BillingSettings />);
    expect(heading()).toHaveTextContent('Your plan is active');
    expect(price()).toEqual(['Next payment: Jan 25, 2027', 'Your plan: $15 a month']);
    expect(screen.getByText('Change your card, get invoices, or cancel.')).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    mock.openBillingPortal.mockResolvedValue({ success: false, error: 'no_customer' });
    fireEvent.click(screen.getByRole('button', { name: 'Manage billing' }));
    await waitFor(() => expect(mock.toastInfo).toHaveBeenCalledWith('There is no plan to manage yet.'));
  });

  it('says when a cancelled plan ends, and offers to keep it', () => {
    mock.state.subscriptionStatus = 'active';
    mock.state.cancelAtPeriodEnd = true;
    mock.state.currentPeriodEnd = at(1, 25, 2027);
    render(<BillingSettings />);
    expect(heading()).toHaveTextContent('Your plan ends Jan 25, 2027');
    expect(screen.getByText('Messages keep going until then. After that, guests stop getting them.')).toBeInTheDocument();
    expect(price()).toEqual(['After Jan 25, 2027: $0']);
    expect(screen.getByRole('button', { name: 'Keep my plan' })).toBeInTheDocument();
  });

  it('restarts an ended plan without promising another trial', async () => {
    mock.state.subscriptionStatus = 'canceled';
    mock.state.currentPeriodEnd = at(12, 1);
    render(<BillingSettings />);
    expect(heading()).toHaveTextContent('Your plan ended Dec 1');
    expect(screen.getByText('Sending is paused. 3 upcoming stays at Gransäng won’t get their messages.')).toBeInTheDocument();
    expect(price()).toEqual(['Today: $15', 'After that: $15 a month']);
    expect(screen.getByText('Cancel anytime.')).toBeInTheDocument();
    expect(page()).not.toMatch(/free trial/i);
    fireEvent.click(screen.getByRole('button', { name: 'Restart for $15 a month' }));
    await waitFor(() => expect(mock.subscribe).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('button', { name: 'Past invoices' }));
    await waitFor(() => expect(mock.openBillingPortal).toHaveBeenCalledOnce());
  });

  it('calls an ended free trial that, with no invoices to look at', async () => {
    Object.assign(mock.state, { subscriptionStatus: 'canceled', hasStripePlan: false, currentPeriodEnd: at(12, 1) });
    render(<BillingSettings />);
    expect(heading()).toHaveTextContent('Your free trial ended Dec 1');
    expect(screen.getByText('Sending is paused. 3 upcoming stays at Gransäng won’t get their messages.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Past invoices' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Start for $15 a month' }));
    await waitFor(() => expect(mock.subscribe).toHaveBeenCalledOnce());
  });

  it('leads a failed payment with what to do', async () => {
    mock.state.subscriptionStatus = 'past_due';
    render(<BillingSettings />);
    expect(heading()).toHaveTextContent('Payment failed');
    expect(screen.getByText('Nothing goes to guests until it’s fixed. Update your card to start again.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Update card' }));
    await waitFor(() => expect(mock.openBillingPortal).toHaveBeenCalledOnce());
    expect(mock.subscribe).not.toHaveBeenCalled();
  });
});
