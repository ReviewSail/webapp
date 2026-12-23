import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TeamSettings } from './TeamSettings';

const mock = vi.hoisted(() => ({
  status: 'inactive' as string | null,
  accountLoading: false,
  members: [] as unknown[],
  invitations: [] as unknown[],
  invoke: vi.fn(),
  subscribe: vi.fn(),
  startTrial: vi.fn(),
  hasStripePlan: true,
  setUp: true,
  openBillingPortal: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('../../integrations/supabase/client', () => ({ supabase: { functions: { invoke: mock.invoke }, from: vi.fn() } }));
vi.mock('../../lib/pagedFetch', () => ({
  fetchAllPages: async (label: string) => (label === 'invitations' ? mock.invitations : mock.members),
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'owner' } }) }));
vi.mock('../../context/ReviewSailContext', () => ({
  useReviewSail: () => ({
    subscriptionStatus: mock.status,
    loading: mock.accountLoading,
    subscribe: mock.subscribe,
    startTrial: mock.startTrial,
    hasStripePlan: mock.hasStripePlan,
    locations: [{ id: 'a', onboardingComplete: mock.setUp }],
    openBillingPortal: mock.openBillingPortal,
    planName: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
  }),
}));
vi.mock('../ui/Toast', () => ({ useToast: () => ({ toast: { error: mock.toastError, success: vi.fn(), info: vi.fn() } }) }));

const owner = { id: 'owner', email: 'owner@example.com', full_name: 'Michael', role: 'admin', created_at: '2026-08-01T00:00:00Z' };
const cleaner = { id: 'cleaner', email: 'anna@example.com', full_name: null, role: 'staff', created_at: '2026-12-01T00:00:00Z' };
const pending = { id: 'inv-1', email: 'cohost@example.com', role: 'staff', expires_at: '2026-12-18T00:00:00Z', created_at: '2026-12-11T00:00:00Z' };

const Where = () => <p>At {useLocation().pathname}</p>;
const show = (ui = <TeamSettings />) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter>{ui}<Where /></MemoryRouter></QueryClientProvider>);

beforeEach(() => {
  mock.status = 'inactive';
  mock.accountLoading = false;
  mock.hasStripePlan = true;
  mock.setUp = true;
  mock.startTrial.mockReset().mockResolvedValue({ success: false, error: 'That didn’t work. Try again.' });
  mock.members = [owner];
  mock.invitations = [];
  mock.invoke.mockReset().mockResolvedValue({ data: { success: true, emailed: true }, error: null });
  mock.subscribe.mockReset().mockResolvedValue({ success: false, error: 'Checkout is busy. Try again.' });
  mock.openBillingPortal.mockReset().mockResolvedValue({ success: false, error: 'Portal is busy. Try again.' });
  mock.toastError.mockReset();
});
afterEach(cleanup);

describe('Team tab without a plan', () => {
  it('shows what a team is for, both roles, and one way to start: the free trial', async () => {
    show();
    expect(await screen.findByRole('heading', { name: 'Bring your team into ReviewSail' })).toBeInTheDocument();
    expect(screen.getByText('One shared feedback inbox')).toBeInTheDocument();
    expect(screen.getByText("Problems get fixed while you're away")).toBeInTheDocument();
    expect(screen.getByText(/adds stays, and handles problems. Can't open Settings/)).toBeInTheDocument();
    expect(screen.getByText(/including Settings, billing, and the team/)).toBeInTheDocument();
    expect(screen.getByText('14 days free, no card needed. Then $15/mo.')).toBeInTheDocument();
    // No form that the server would refuse.
    expect(screen.queryByRole('textbox', { name: 'Email address' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Start your free trial' }));
    await waitFor(() => expect(mock.startTrial).toHaveBeenCalledOnce());
    expect(mock.toastError).toHaveBeenCalledWith('That didn’t work. Try again.');
    expect(mock.subscribe).not.toHaveBeenCalled();
    expect(mock.openBillingPortal).not.toHaveBeenCalled();
  });

  it('sends a host who hasn’t finished setting up there: that starts the trial', async () => {
    mock.setUp = false;
    show();
    expect(await screen.findByText('Your 14-day free trial starts by itself then. No card needed.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Finish setting up' }));
    expect(screen.getByText('At /dashboard')).toBeInTheDocument();
    expect(mock.startTrial).not.toHaveBeenCalled();
  });

  it('asks a host whose free trial ended to start the plan', async () => {
    mock.status = 'canceled'; mock.hasStripePlan = false;
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Start plan' }));
    await waitFor(() => expect(mock.subscribe).toHaveBeenCalledOnce());
  });

  it('offers to restart a plan that ended, without promising another free trial', async () => {
    mock.status = 'canceled';
    show();
    expect(await screen.findByRole('button', { name: 'Restart plan' })).toBeInTheDocument();
    expect(screen.getByText('$15/mo. Cancel any time.')).toBeInTheDocument();
    expect(screen.queryByText(/14 days free/)).not.toBeInTheDocument();
  });

  it('sends a failed payment to the billing portal', async () => {
    mock.status = 'past_due';
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Update payment' }));
    await waitFor(() => expect(mock.openBillingPortal).toHaveBeenCalledOnce());
    expect(mock.subscribe).not.toHaveBeenCalled();
  });

  it('waits for the account before deciding which view to show', async () => {
    mock.status = 'inactive';
    mock.accountLoading = true;
    show();
    expect(await screen.findByLabelText('Loading your team')).toBeInTheDocument();
    expect(screen.queryByText('Bring your team into ReviewSail')).not.toBeInTheDocument();
  });
});

describe('Team tab on a plan or free trial', () => {
  it.each(['trialing', 'active'])('lets a %s account invite someone', async (status) => {
    mock.status = status;
    show();
    expect(await screen.findByText("You're the only person here")).toBeInTheDocument();
    expect(screen.queryByText('Bring your team into ReviewSail')).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole('textbox', { name: 'Email address' }), { target: { value: 'anna@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));
    await waitFor(() =>
      expect(mock.invoke).toHaveBeenCalledWith('invite-team-member', { body: { email: 'anna@example.com', role: 'staff' } }),
    );
    expect(screen.getByText(/^Sees guests and feedback/)).toBeInTheDocument();
  });

  it('lists the team, with resend for pending invites', async () => {
    mock.status = 'trialing';
    mock.members = [owner, cleaner];
    mock.invitations = [pending];
    show();
    expect(await screen.findByText('anna@example.com')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Role for anna@example.com' })).toHaveValue('staff');
    expect(screen.getByRole('button', { name: 'Remove anna@example.com' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resend' })).toBeInTheDocument();
    expect(screen.queryByText(/nobody new can join/)).not.toBeInTheDocument();
  });

  it('shows the email for someone who never set a name, not signup’s "New Member"', async () => {
    mock.status = 'active';
    mock.members = [owner, { ...cleaner, full_name: 'New Member' }];
    show();
    expect(await screen.findByText('anna@example.com')).toBeInTheDocument();
    expect(screen.queryByText('New Member')).not.toBeInTheDocument();
    expect(screen.getByText('AN')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove anna@example.com' })).toBeInTheDocument();
  });
});

describe('Team tab after a plan lapses', () => {
  it('says a free trial ended, not a plan', async () => {
    mock.status = 'canceled'; mock.hasStripePlan = false; mock.members = [owner, cleaner];
    show();
    expect(await screen.findByText('Your free trial has ended, so nobody new can join. Everyone already here keeps their access.')).toBeInTheDocument();
  });

  it.each([
    ['canceled', 'Your plan has ended, so nobody new can join.', 'Restart plan'],
    ['past_due', "Your last payment didn't go through, so nobody new can join.", 'Update payment'],
  ])('keeps a %s team in place and blocks only new invites', async (status, line, action) => {
    mock.status = status;
    mock.members = [owner, cleaner];
    mock.invitations = [pending];
    show();
    expect(await screen.findByText('anna@example.com')).toBeInTheDocument();
    expect(screen.getByText(`${line} Everyone already here keeps their access.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: action })).toBeInTheDocument();
    // Existing people can still be managed; nobody new can be asked in.
    expect(screen.getByRole('button', { name: 'Remove anna@example.com' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Revoke' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resend' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Email address' })).not.toBeInTheDocument();
  });
});
