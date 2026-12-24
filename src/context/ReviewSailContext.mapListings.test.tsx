import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { createTestQueryClient } from '../test/queryWrapper';
import { ReviewSailProvider, useReviewSail } from './ReviewSailContext';

// A stand-in for the property's row: it answers only the columns that were asked for.
const row = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('./AuthContext', () => ({ useAuth: () => ({ role: 'admin', session: { user: { id: 'user-a', email: 'owner@example.invalid' } } }) }));
vi.mock('../integrations/supabase/client', () => ({ supabase: {
  rpc: async () => ({ data: null, error: null }), functions: { invoke: async () => ({ data: null, error: null }) },
  from: (table: string) => {
    let columns = '';
    const builder: any = new Proxy({}, { get: (_, key) => {
      if (key === 'then') {
        const asked = columns.split(',').map(name => name.trim());
        const data = table === 'users' ? { account_id: 'account-a' } : table === 'accounts' ? { subscription_status: 'active' }
          : table === 'locations' ? [Object.fromEntries(Object.entries(row.current).filter(([name]) => asked.includes(name)))]
          : table === 'digest_settings' ? null : [];
        return (done: (value: unknown) => unknown) => Promise.resolve({ data, error: null }).then(done);
      }
      return (...args: any[]) => {
        if (key === 'select') columns = args[0];
        if (key === 'update' && table === 'locations') Object.assign(row.current, args[0]);
        return builder;
      };
    } });
    return builder;
  },
} }));
beforeEach(() => { row.current = { id: 'loft', name: 'Loft 22', place_kind: null, maps_done: false }; });

it('keeps the kind of place and the maps tick with the property', async () => {
  const client = createTestQueryClient();
  const { result } = renderHook(() => useReviewSail(), { wrapper: ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}><ReviewSailProvider>{children}</ReviewSailProvider></QueryClientProvider>
  ) });
  await waitFor(() => expect(result.current.locations[0]).toMatchObject({ placeKind: null, mapsDone: false }));
  await act(() => result.current.updateLocationSettings('loft', { placeKind: 'lodging', mapsDone: true }));
  expect(row.current).toMatchObject({ place_kind: 'lodging', maps_done: true });
  await waitFor(() => expect(result.current.locations[0]).toMatchObject({ placeKind: 'lodging', mapsDone: true }));
});
