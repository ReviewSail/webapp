import type { ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestQueryClient } from '../test/queryWrapper';
import { ReviewSailProvider, useReviewSail } from './ReviewSailContext';
import type { GuestFormValues } from '../lib/guestForm';

type Call = { table: string; action: 'update' | 'delete' | 'select'; payload?: Record<string, unknown>; filters: string[] };
const mock = vi.hoisted(() => ({
  from: vi.fn(),
  calls: [] as Call[],
  /** What a write or the other-stays lookup gets back, by table and action. */
  answers: {} as Record<string, { data: unknown; error: unknown }>,
}));
vi.mock('../integrations/supabase/client', () => ({ supabase: { from: mock.from, rpc: vi.fn(), functions: { invoke: vi.fn() } } }));
vi.mock('./AuthContext', () => ({
  useAuth: () => ({ session: { user: { id: 'user-a', email: 'owner@example.invalid' } } }),
}));

beforeEach(() => {
  mock.calls = [];
  mock.answers = {};
  mock.from.mockReset().mockImplementation((table: string) => {
    let call: Call | null = null;
    const loads = () => {
      if (table === 'users') return { data: { account_id: 'account-a' }, error: null };
      if (table === 'accounts') return { data: { subscription_status: 'active' }, error: null };
      return { data: table === 'digest_settings' ? null : [], error: null };
    };
    const result = () => (call ? mock.answers[`${table}.${call.action}`] ?? { data: [{ id: 'row' }], error: null } : loads());
    // Filters come before limit() on a read, so they wait until the read is known to be the lookup.
    const filters: string[] = [];
    const filter = (name: string) => (column: string, value: unknown) => { (call?.filters ?? filters).push(`${name} ${column} ${value}`); return builder; };
    const builder: any = {
      select: () => builder, order: () => builder, range: () => builder, single: () => builder, maybeSingle: () => builder,
      limit: () => { if (!call) { call = { table, action: 'select', filters }; mock.calls.push(call); } return builder; },
      eq: (column: string, value: unknown) => filter('eq')(column, value),
      neq: (column: string, value: unknown) => filter('neq')(column, value),
      update: (payload: Record<string, unknown>) => { call = { table, action: 'update', payload, filters: [] }; mock.calls.push(call); return builder; },
      delete: () => { call = { table, action: 'delete', filters: [] }; mock.calls.push(call); return builder; },
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
    };
    return builder;
  });
});

async function provider() {
  const client = createTestQueryClient();
  const hook = renderHook(() => useReviewSail(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}><ReviewSailProvider>{children}</ReviewSailProvider></QueryClientProvider>
    ),
  });
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  mock.calls = [];
  return hook.result.current;
}

const values: GuestFormValues = {
  firstName: ' Test ', lastName: 'Guest ', email: ' guest@example.invalid ', phone: '',
  checkinDate: '2026-12-12', expectedArrival: '15:30', checkoutDate: '2026-12-14', source: 'booking_com',
};

describe('saving a guest’s changes', () => {
  it('writes the guest, then the stay, each by its own id', async () => {
    const app = await provider();
    await app.updateGuestStay('guest-1', 'stay-1', values);
    expect(mock.calls).toEqual([
      { table: 'customers', action: 'update', filters: ['eq id guest-1'],
        payload: { first_name: 'Test', last_name: 'Guest', email: 'guest@example.invalid', phone: null } },
      { table: 'orders', action: 'update', filters: ['eq id stay-1'],
        payload: { checkout_date: '2026-12-14', checkin_date: '2026-12-12', expected_arrival: '15:30', source: 'booking_com' } },
    ]);
  });

  it('drops the arrival time with the check-in date', async () => {
    const app = await provider();
    await app.updateGuestStay('guest-1', 'stay-1', { ...values, checkinDate: '' });
    expect(mock.calls[1].payload).toMatchObject({ checkin_date: null, expected_arrival: null });
  });

  it('treats a write that changed no row as failed, and stops before the stay', async () => {
    mock.answers['customers.update'] = { data: [], error: null };
    const app = await provider();
    await expect(app.updateGuestStay('guest-1', 'stay-1', values)).rejects.toThrow('We couldn’t save the guest’s details.');
    expect(mock.calls.map(call => call.table)).toEqual(['customers']);
  });

  it('says which half was saved when the stay fails', async () => {
    mock.answers['orders.update'] = { data: null, error: { message: 'denied' } };
    const app = await provider();
    await expect(app.updateGuestStay('guest-1', 'stay-1', values)).rejects.toThrow('The guest’s details were saved, but not the stay’s dates or source.');
  });
});

describe('cancelling and restoring a stay', () => {
  it('marks the stay cancelled, and back to a normal stay', async () => {
    const app = await provider();
    await app.setStayCancelled('stay-1', true);
    await app.setStayCancelled('stay-1', false);
    expect(mock.calls).toEqual([
      { table: 'orders', action: 'update', payload: { status: 'cancelled' }, filters: ['eq id stay-1'] },
      { table: 'orders', action: 'update', payload: { status: 'completed' }, filters: ['eq id stay-1'] },
    ]);
  });

  it('fails when no stay changed', async () => {
    mock.answers['orders.update'] = { data: [], error: null };
    const app = await provider();
    await expect(app.setStayCancelled('stay-1', true)).rejects.toThrow('We couldn’t cancel this stay.');
  });
});

describe('deleting a guest', () => {
  it('deletes the guest, and so everything of theirs, when this is their only stay', async () => {
    mock.answers['orders.select'] = { data: [], error: null };
    const app = await provider();
    await app.deleteGuestStay('guest-1', 'stay-1');
    expect(mock.calls).toEqual([
      { table: 'orders', action: 'select', filters: ['eq customer_id guest-1', 'neq id stay-1'] },
      { table: 'customers', action: 'delete', filters: ['eq id guest-1'] },
    ]);
  });

  it('deletes only this stay when the guest has another', async () => {
    mock.answers['orders.select'] = { data: [{ id: 'stay-2' }], error: null };
    const app = await provider();
    await app.deleteGuestStay('guest-1', 'stay-1');
    expect(mock.calls[1]).toEqual({ table: 'orders', action: 'delete', filters: ['eq id stay-1'] });
  });

  it('deletes nothing when it can’t tell whether the guest has other stays', async () => {
    mock.answers['orders.select'] = { data: null, error: { message: 'timeout' } };
    const app = await provider();
    await expect(app.deleteGuestStay('guest-1', 'stay-1')).rejects.toThrow('We couldn’t delete this guest.');
    expect(mock.calls.filter(call => call.action === 'delete')).toEqual([]);
  });

  it('fails when nothing was deleted', async () => {
    mock.answers['orders.select'] = { data: [], error: null };
    mock.answers['customers.delete'] = { data: [], error: null };
    const app = await provider();
    await expect(app.deleteGuestStay('guest-1', 'stay-1')).rejects.toThrow('We couldn’t delete this guest.');
  });
});
