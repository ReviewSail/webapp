import { beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { GuestDetailPanel } from './GuestDetailPanel';
import type { ReviewRequest } from '../../context/ReviewSailContext';

const eligibility = vi.hoisted(() => vi.fn());
vi.mock('../../context/ReviewSailContext', () => ({ canResendRequest: eligibility }));
beforeEach(() => { eligibility.mockReset().mockReturnValue(true); });

function show(status: ReviewRequest['status'], send = vi.fn().mockResolvedValue(true)) {
  render(<GuestDetailPanel
    request={{ id: '22222222-2222-4222-8222-222222222222', orderId: 'stay-test', status }}
    order={{ id: 'stay-test', customerId: 'guest-test', locationId: 'location-test', status: 'completed', checkoutDate: '2026-11-29' }}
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
  expect(eligibility).toHaveBeenCalledWith('sent');
});

it('respects the shared send eligibility policy for a guest who opted out', () => {
  eligibility.mockReturnValue(false);
  const send = show('opted_out');
  expect(eligibility).toHaveBeenCalledWith('opted_out');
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
