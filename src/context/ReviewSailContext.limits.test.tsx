import type { ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { createTestQueryClient } from '../test/queryWrapper';
import { ReviewSailProvider, useReviewSail } from './ReviewSailContext';

const mock = vi.hoisted(() => ({ status: 'active', refusal: null as { message: string } | null, approval: null as unknown, rpc: vi.fn(), orders: {} as Record<string, unknown[][]> }));
vi.mock('./AuthContext', () => ({ useAuth: () => ({ role: 'admin', session: { user: { id: 'user-a', email: 'owner@example.invalid' } } }) }));
vi.mock('../integrations/supabase/client', () => ({ supabase: {
  rpc: mock.rpc, functions: { invoke: vi.fn(async () => ({ data: null, error: null })) },
  from: (table: string) => {
    let writing = false;
    const builder: any = new Proxy({}, { get: (_, key) => {
      if (key === 'then') {
        const data = table === 'users' ? { account_id: 'account-a' } : table === 'accounts' ? { subscription_status: mock.status }
          : table === 'locations' ? [{ id: 'loft', name: 'Loft 22', sms_sender_name: 'Loft 22', sender_approvals: mock.approval }]
          : table === 'digest_settings' ? null : [];
        return (done: (value: unknown) => unknown) => Promise.resolve({ data: writing ? null : data, error: writing ? mock.refusal : null }).then(done);
      }
      return (...args: unknown[]) => {
        if (key === 'update') writing = true;
        if (key === 'order') (mock.orders[table] ??= []).push(args);
        return builder;
      };
    } });
    return builder;
  },
} }));

const limits = { emailsToday: 30, emailsPerDay: 100, textsToday: 2, textsPerDay: 20, textsThisMonth: 9, textsPerMonth: 150 };
beforeEach(() => {
  mock.status = 'active'; mock.refusal = null; mock.orders = {};
  mock.approval = { sender_name: 'Loft 22', property_name: 'Loft 22', state: 'approved' };
  mock.rpc.mockReset().mockResolvedValue({ data: limits, error: null });
});

async function app() {
  const client = createTestQueryClient();
  const { result } = renderHook(() => useReviewSail(), { wrapper: ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}><ReviewSailProvider>{children}</ReviewSailProvider></QueryClientProvider>
  ) });
  await waitFor(() => expect(result.current.locations).toHaveLength(1));
  return result;
}

it('reads what the account may send, and the answer about each sender name', async () => {
  const result = await app();
  await waitFor(() => expect(result.current.sendingLimits).toEqual(limits));
  expect(mock.rpc).toHaveBeenCalledWith('my_sending_limits');
  expect(result.current.locations[0].senderApproval).toEqual({ senderName: 'Loft 22', propertyName: 'Loft 22', state: 'approved' });
});

it('takes the answer as a list too, and none as none', async () => {
  mock.approval = [{ sender_name: 'Loft 22', property_name: 'Loft 22', state: 'refused' }];
  expect((await app()).current.locations[0].senderApproval?.state).toBe('refused');
  mock.approval = [];
  expect((await app()).current.locations[0].senderApproval).toBeNull();
});

it('asks for no limits without a plan, and says nothing when they can’t be read', async () => {
  mock.status = 'inactive';
  await app();
  expect(mock.rpc).not.toHaveBeenCalled();
  mock.status = 'trialing';
  mock.rpc.mockResolvedValue({ data: null, error: { message: 'function does not exist' } });
  const result = await app();
  await waitFor(() => expect(mock.rpc).toHaveBeenCalled());
  expect(result.current.sendingLimits).toBeNull();
});

it('explains a save the database refuses', async () => {
  const result = await app();
  mock.refusal = { message: 'new row for relation "locations" violates check constraint "locations_name_no_contact_details"' };
  await expect(result.current.updateLocationSettings('loft', { name: 'evil.example' })).rejects.toThrow(/out of the property name/);
});

it.each(['customers', 'orders', 'review_requests', 'message_events', 'guest_feedback'])('reads %s newest first, so a very long list loses its oldest rows', async table => {
  await app();
  await waitFor(() => expect(mock.orders[table]?.slice(0, 2)).toEqual([['created_at', { ascending: false }], ['id']]));
});
