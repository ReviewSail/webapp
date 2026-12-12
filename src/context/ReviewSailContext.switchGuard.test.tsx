import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createTestQueryClient } from '../test/queryWrapper';
import { ReviewSailProvider, useReviewSail } from './ReviewSailContext';
import { holdPropertySwitch } from '../lib/propertySwitchGuard';

const from = vi.hoisted(() => vi.fn());
vi.mock('../integrations/supabase/client', () => ({ supabase: { from, rpc: vi.fn(), functions: { invoke: vi.fn() } } }));
vi.mock('./AuthContext', () => ({
  useAuth: () => ({ session: { user: { id: 'user-a', email: 'owner@example.invalid' } } }),
}));

beforeEach(() => {
  from.mockReset().mockImplementation((table: string) => {
    const result = () => {
      if (table === 'users') return { data: { account_id: 'account-a' }, error: null };
      if (table === 'accounts') return { data: { subscription_status: 'active' }, error: null };
      if (table === 'locations') return { data: [{ id: 'loc-a', name: 'Harbour Inn', timezone: 'UTC' }, { id: 'loc-b', name: 'Lake Cabin', timezone: 'UTC' }], error: null };
      return { data: table === 'digest_settings' ? null : [], error: null };
    };
    const builder: any = {
      select: () => builder, eq: () => builder, order: () => builder, range: () => builder,
      single: () => builder, maybeSingle: () => builder, limit: () => builder,
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
    };
    return builder;
  });
});

let release: (() => void) | null = null;
afterEach(() => { release?.(); release = null; });

async function provider() {
  const client = createTestQueryClient();
  const hook = renderHook(() => useReviewSail(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}><ReviewSailProvider>{children}</ReviewSailProvider></QueryClientProvider>
    ),
  });
  await waitFor(() => expect(hook.result.current.locations).toHaveLength(2));
  expect(hook.result.current.activeLocationId).toBe('loc-a');
  return hook.result;
}

it('keeps the open property when a page holding changes says no', async () => {
  const result = await provider();
  release = holdPropertySwitch(() => false);
  act(() => result.current.setActiveLocationId('loc-b'));
  expect(result.current.activeLocationId).toBe('loc-a');
});

it('opens the other property when the page lets it go', async () => {
  const result = await provider();
  release = holdPropertySwitch(() => true);
  act(() => result.current.setActiveLocationId('loc-b'));
  expect(result.current.activeLocationId).toBe('loc-b');
});

it('does not ask when the open property is chosen again', async () => {
  const result = await provider();
  const ask = vi.fn(() => false);
  release = holdPropertySwitch(ask);
  act(() => result.current.setActiveLocationId('loc-a'));
  expect(ask).not.toHaveBeenCalled();
});
