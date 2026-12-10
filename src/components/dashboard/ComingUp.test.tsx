import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ComingUp } from './ComingUp';

const rpc = vi.hoisted(() => ({ result: { data: [] as unknown, error: null as unknown }, calls: [] as unknown[] }));
vi.mock('../../integrations/supabase/client', () => ({
  supabase: { rpc: (name: string, args: unknown) => { rpc.calls.push([name, args]); return { abortSignal: async () => rpc.result }; } },
}));

const now = new Date('2026-12-08T21:30:00Z');
const show = (deviceZone = 'Europe/Stockholm') => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
  <ComingUp locationId="loc" timezone="Europe/Stockholm" deviceZone={deviceZone} now={now}
    orders={[{ id: 'stay', locationId: 'loc', customerId: 'guest', status: 'completed', checkoutDate: '2026-12-07' }]}
    customers={[{ id: 'guest', firstName: 'Anna', lastName: 'Berg', email: null }]} />
</QueryClientProvider>);

describe('Coming up', () => {
  it('asks for this property’s next three days and lists what goes out', async () => {
    rpc.calls = [];
    rpc.result = { data: [{ order_id: 'stay', kind: 'google', due_at: '2026-12-09T09:00:00Z' }], error: null };
    show();
    expect(await screen.findByText('Tomorrow, 10:00 AM')).toBeVisible();
    expect(screen.getByText('Google review reminder')).toBeVisible();
    expect(screen.getByText(/to Anna Berg/)).toBeVisible();
    expect(rpc.calls).toEqual([['upcoming_guest_messages', { p_location_id: 'loc', p_hours: 72 }]]);
  });
  it('adds the host’s own time when they are away from the property', async () => {
    rpc.result = { data: [{ order_id: 'stay', kind: 'google', due_at: '2026-12-09T09:00:00Z' }], error: null };
    show('America/New_York');
    expect(await screen.findByText('Tomorrow, 10:00 AM')).toBeVisible();
    expect(screen.getByText('4:00 AM your time')).toBeVisible();
  });
  it('says so when nothing is planned', async () => {
    rpc.result = { data: [], error: null };
    show();
    expect(await screen.findByText('Nothing planned for the next 3 days.')).toBeVisible();
  });
  it('does not turn a failed check into an empty schedule', async () => {
    rpc.result = { data: null, error: { message: 'down' } };
    show();
    expect(await screen.findByText(/Couldn’t check what’s planned/)).toBeVisible();
    expect(screen.queryByText('Nothing planned for the next 3 days.')).not.toBeInTheDocument();
  });
});
