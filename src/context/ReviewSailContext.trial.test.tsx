import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestQueryClient } from '../test/queryWrapper';
import { ReviewSailProvider, useReviewSail } from './ReviewSailContext';

// A stand-in for the database: finishing setup starts the trial there, not here.
const mock = vi.hoisted(() => ({
  account: {} as Record<string, unknown>, complete: false, sites: null as string[] | null,
  rpc: vi.fn(), invoke: vi.fn(),
}));
vi.mock('./AuthContext', () => ({ useAuth: () => ({ role: 'admin', session: { user: { id: 'user-a', email: 'owner@example.invalid' } } }) }));
vi.mock('../integrations/supabase/client', () => ({ supabase: {
  rpc: mock.rpc, functions: { invoke: mock.invoke },
  from: (table: string) => {
    const builder: any = new Proxy({}, { get: (_, key) => {
      if (key === 'then') {
        const data = table === 'users' ? { account_id: 'account-a' } : table === 'accounts' ? { ...mock.account }
          : table === 'locations' ? [{ id: 'loft', name: 'Loft 22', onboarding_complete: mock.complete, booking_sites: mock.sites }]
          : table === 'digest_settings' ? null : [];
        return (done: (value: unknown) => unknown) => Promise.resolve({ data, error: null }).then(done);
      }
      return (...args: any[]) => {
        if (key === 'update' && table === 'locations') {
          if ('onboarding_complete' in args[0]) mock.complete = args[0].onboarding_complete;
          if ('booking_sites' in args[0]) mock.sites = args[0].booking_sites;
          if (mock.complete && String(mock.sites) !== 'airbnb') mock.account = { subscription_status: 'trialing', current_period_end: '2027-01-06T10:00:00Z' };
        }
        return builder;
      };
    } });
    return builder;
  },
} }));

beforeEach(() => {
  mock.account = { subscription_status: 'inactive' }; mock.complete = false; mock.sites = null;
  mock.rpc.mockReset().mockResolvedValue({ data: null, error: null });
  mock.invoke.mockReset().mockResolvedValue({ data: { hasCard: true }, error: null });
});
async function app() {
  const client = createTestQueryClient();
  const { result } = renderHook(() => useReviewSail(), { wrapper: ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}><ReviewSailProvider>{children}</ReviewSailProvider></QueryClientProvider>
  ) });
  await waitFor(() => expect(result.current.locations).toHaveLength(1));
  return result;
}

describe('the free trial', () => {
  it('shows as soon as setup is finished', async () => {
    const result = await app();
    expect(result.current.subscriptionStatus).toBe('inactive');
    await act(() => result.current.completeOnboarding('loft'));
    await waitFor(() => expect(result.current.locations[0].onboardingComplete).toBe(true));
    expect(result.current).toMatchObject({ subscriptionStatus: 'trialing', currentPeriodEnd: '2027-01-06T10:00:00Z', hasStripePlan: false });
  });
  it('shows once a host with only Airbnb guests adds another site', async () => {
    mock.complete = true; mock.sites = ['airbnb'];
    const result = await app();
    await act(() => result.current.updateLocationSettings('loft', { bookingSites: ['direct'] }));
    await waitFor(() => expect(result.current.subscriptionStatus).toBe('trialing'));
  });
  it('has no card, and Stripe isn’t asked about one, until there is a plan there', async () => {
    mock.account = { subscription_status: 'trialing' };
    const result = await app();
    await waitFor(() => expect(result.current.cardOnFile).toBe(false));
    expect(mock.invoke).not.toHaveBeenCalled();
    mock.account = { subscription_status: 'trialing', stripe_subscription_id: 'sub_1' };
    const withCard = await app();
    await waitFor(() => expect(withCard.current.cardOnFile).toBe(true));
    expect(withCard.current.hasStripePlan).toBe(true);
  });
  it('can be started by hand on an account set up before it was automatic', async () => {
    const result = await app();
    mock.rpc.mockImplementation(async (name: string) => {
      if (name === 'start_free_trial') mock.account = { subscription_status: 'trialing' };
      return { data: name === 'start_free_trial' ? true : null, error: null };
    });
    let outcome: unknown;
    await act(async () => { outcome = await result.current.startTrial(); });
    expect(outcome).toEqual({ success: true });
    await waitFor(() => expect(result.current.subscriptionStatus).toBe('trialing'));
  });
  it('says why it can’t start', async () => {
    const result = await app();
    const answer = async (reply: unknown) => {
      mock.rpc.mockResolvedValue(reply);
      let outcome: any; await act(async () => { outcome = await result.current.startTrial(); });
      expect(outcome.success).toBe(false);
      return outcome.error;
    };
    expect(await answer({ data: false, error: null })).toBe('This account has already had its free trial.');
    expect(await answer({ data: null, error: { message: 'setup_unfinished' } })).toBe('Finish setting up your property first. That starts the trial.');
    expect(await answer({ data: null, error: { message: 'boom' } })).toBe('We couldn’t start your free trial. Try again in a moment.');
  });
});
