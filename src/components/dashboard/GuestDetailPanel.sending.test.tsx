import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GuestDetailPanel } from './GuestDetailPanel';
import type { ReviewRequest } from '../../context/ReviewSailContext';

const eligibility = vi.hoisted(() => vi.fn());
vi.mock('../../context/ReviewSailContext', () => ({ canResendRequest: eligibility }));
beforeEach(() => { eligibility.mockReset().mockReturnValue(true); });

function show(status: ReviewRequest['status'], send = vi.fn().mockResolvedValue(true)) {
  render(<GuestDetailPanel
    request={{ id: '22222222-2222-4222-8222-222222222222', orderId: 'stay-test', status }}
    order={{ id: 'stay-test', customerId: 'guest-test', locationId: 'location-test', status: 'completed', checkoutDate: '2026-11-29', source: 'direct' }}
    customer={{ id: 'guest-test', firstName: 'Test', lastName: 'Guest', email: 'guest@example.invalid' }}
    events={[]} onClose={vi.fn()} onResend={send} />);
  return send;
}

it('allows the first manual invite from a pending guest and disables repeat clicks while sending', async () => {
  let complete!: (value: boolean) => void;
  const send = vi.fn(() => new Promise<boolean>(resolve => { complete = resolve; }));
  show('pending', send);
  const button = screen.getByRole('button', { name: 'Send Invite' });
  fireEvent.click(button);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith('22222222-2222-4222-8222-222222222222');
  expect(button).toBeDisabled();
  await act(async () => { complete(true); });
  expect(screen.getByRole('button', { name: /Accepted/ })).toBeDisabled();
});

it('keeps the resend action for an already-sent invite', () => {
  show('sent');
  expect(screen.getByRole('button', { name: 'Resend Invite' })).toBeEnabled();
  expect(eligibility).toHaveBeenCalledWith('sent', 'direct');
});

it('respects the shared send eligibility policy for a guest who opted out', () => {
  eligibility.mockReturnValue(false);
  const send = show('opted_out');
  expect(eligibility).toHaveBeenCalledWith('opted_out', 'direct');
  expect(screen.queryByRole('button', { name: /Send Invite|Resend Invite/ })).not.toBeInTheDocument();
  expect(send).not.toHaveBeenCalled();
});

it('leaves the manual action usable when the send was rejected', async () => {
  show('pending', vi.fn().mockResolvedValue(false));
  fireEvent.click(screen.getByRole('button', { name: 'Send Invite' }));
  await act(async () => {});
  expect(screen.getByRole('button', { name: 'Send Invite' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: /Accepted/ })).not.toBeInTheDocument();
});

// Stays are saved as calendar days (midnight UTC), so a host west of Greenwich
// must still see the day that was entered.
afterEach(() => vi.unstubAllEnvs());

function showDates(checkoutDate: string, createdAt?: string) {
  render(<GuestDetailPanel
    request={{ id: '33333333-3333-4333-8333-333333333333', orderId: 'stay-test', status: 'pending', createdAt }}
    order={{ id: 'stay-test', customerId: 'guest-test', locationId: 'location-test', status: 'completed', checkoutDate }}
    customer={{ id: 'guest-test', firstName: 'Test', lastName: 'Guest', email: 'guest@example.invalid' }}
    events={[]} onClose={vi.fn()} onResend={vi.fn()} />);
}

it.each(['America/New_York', 'Europe/Stockholm', 'Pacific/Auckland'])('shows the checkout day that was saved when viewed from %s', zone => {
  vi.stubEnv('TZ', zone);
  showDates('2026-11-29T00:00:00+00:00');
  expect(screen.getByText('Checkout: Nov 29, 2026')).toBeInTheDocument();
  cleanup();
});

it('shows when the request was created, not the checkout day', () => {
  showDates('2026-11-29T00:00:00+00:00', '2026-11-20T12:00:00+00:00');
  expect(screen.getByText('Created: Nov 20, 2026')).toBeInTheDocument();
  cleanup();
});

it('leaves out the created line when that time is unknown', () => {
  showDates('2026-11-29T00:00:00+00:00');
  expect(screen.queryByText(/^Created:/)).not.toBeInTheDocument();
  cleanup();
});

it('shows a bounced email in the guest’s history, by name', () => {
  render(<GuestDetailPanel
    request={{ id: '44444444-4444-4444-8444-444444444444', orderId: 'stay-test', status: 'sent', sentAt: '2026-12-08T09:00:00+00:00' }}
    order={{ id: 'stay-test', customerId: 'guest-test', locationId: 'location-test', status: 'completed', checkoutDate: '2026-12-08' }}
    customer={{ id: 'guest-test', firstName: 'Test', lastName: 'Guest', email: 'guest@example.invalid' }}
    events={[
      { id: 'e1', requestId: '44444444-4444-4444-8444-444444444444', eventType: 'sent', createdAt: '2026-12-08T09:00:00+00:00' },
      { id: 'e2', requestId: '44444444-4444-4444-8444-444444444444', eventType: 'bounced', createdAt: '2026-12-08T09:01:00+00:00' },
    ]}
    onClose={vi.fn()} onResend={vi.fn()} />);
  expect(screen.getByText('Email bounced')).toBeInTheDocument();
  expect(screen.getByText('Sent')).toBeInTheDocument();
  cleanup();
});
