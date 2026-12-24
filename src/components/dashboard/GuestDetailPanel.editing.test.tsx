import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { GuestDetailPanel, type GuestStayActions } from './GuestDetailPanel';
import type { Order, ReviewRequest } from '../../context/ReviewSailContext';

vi.mock('../../context/ReviewSailContext', () => ({ canResendRequest: (status: string) => ['pending', 'sent'].includes(status) }));

let actions: GuestStayActions & { onSave: ReturnType<typeof vi.fn>; onSetCancelled: ReturnType<typeof vi.fn>; onDelete: ReturnType<typeof vi.fn> };
beforeEach(() => {
  actions = {
    onSave: vi.fn().mockResolvedValue(undefined),
    onSetCancelled: vi.fn().mockResolvedValue(undefined),
    onDelete: vi.fn().mockResolvedValue(undefined),
    otherStays: 0,
    hasNotes: false,
  };
});

function show({ request = {}, order = {}, customer = {}, withActions = true, onClose = vi.fn() }: {
  request?: Partial<ReviewRequest>; order?: Partial<Order>; customer?: Record<string, unknown>;
  withActions?: boolean | Partial<GuestStayActions>; onClose?: () => void;
} = {}) {
  render(<GuestDetailPanel
    request={{ id: '22222222-2222-4222-8222-222222222222', orderId: 'stay-test', status: 'pending', ...request }}
    order={{ id: 'stay-test', customerId: 'guest-test', locationId: 'location-test', status: 'completed',
      checkinDate: '2026-12-12T00:00:00+00:00', checkoutDate: '2026-12-14T00:00:00+00:00', source: 'direct', ...order }}
    customer={{ id: 'guest-test', firstName: 'Test', lastName: 'Guest', email: 'guest@example.invalid', phone: null, ...customer }}
    events={[]} onClose={onClose} onResend={vi.fn().mockResolvedValue(true)}
    actions={withActions === false ? undefined : { ...actions, ...(withActions === true ? {} : withActions) }} />);
}

describe('fixing a guest', () => {
  it('opens the guest’s saved details and dates, as typed', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByRole('heading', { name: 'Edit Test Guest' })).toBeInTheDocument();
    expect(screen.getByLabelText('First name')).toHaveValue('Test');
    expect(screen.getByLabelText('Email')).toHaveValue('guest@example.invalid');
    // Saved as midnight UTC and shown as that day, wherever the host is.
    expect(screen.getByLabelText('Check-in date')).toHaveValue('2026-12-12');
    expect(screen.getByLabelText('Check-out date')).toHaveValue('2026-12-14');
    expect(screen.getByLabelText('Where they booked')).toHaveValue('direct');
  });

  it('saves a phone added to a guest who had none, then shows the guest again', async () => {
    show({ customer: { email: null, phone: null } });
    expect(screen.getByText(/No email or phone, so nothing can be sent. Use Edit to add one./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '+46 70 123 45 67' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save changes' })); });
    expect(actions.onSave).toHaveBeenCalledWith(expect.objectContaining({
      firstName: 'Test', lastName: 'Guest', email: '', phone: '+46 70 123 45 67', checkinDate: '2026-12-12', checkoutDate: '2026-12-14', source: 'direct',
    }));
    expect(screen.getByRole('heading', { name: 'Guest Details' })).toBeInTheDocument();
  });

  it('uses the Add guests rules and saves nothing that breaks them', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Check-in date'), { target: { value: '2026-12-20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Check-in date is after check-out date');
    expect(actions.onSave).not.toHaveBeenCalled();
  });

  it('keeps the form and says so when saving fails', async () => {
    actions.onSave.mockRejectedValue(new Error('We couldn’t save the guest’s details. Please try again.'));
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Last name'), { target: { value: 'Gast' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save changes' })); });
    expect(screen.getByRole('alert')).toHaveTextContent('We couldn’t save the guest’s details.');
    expect(screen.getByLabelText('Last name')).toHaveValue('Gast');
  });

  it('marks the stay Airbnb when an Airbnb relay address is typed', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'test.guest@guest.airbnb.com' } });
    expect(screen.getByLabelText('Where they booked')).toHaveValue('airbnb');
    expect(screen.getByText('Airbnb stays are kept for your records, not messaged.')).toBeInTheDocument();
  });

  it('says how to send the invite to a new address', () => {
    show({ request: { status: 'sent', sentAt: '2026-12-14T13:00:00Z' } });
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByText('To send the invite to a new email or phone, save it, then choose Resend invite.')).toBeInTheDocument();
  });

  it('says a new address doesn’t bring back messages already sent, once the invite can’t be resent', () => {
    show({ request: { status: 'clicked', sentAt: '2026-12-14T13:00:00Z' } });
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByText('Messages already sent aren’t sent again to a new email or phone.')).toBeInTheDocument();
  });

  it('steps back from editing on Escape instead of closing the panel', () => {
    const onClose = vi.fn();
    show({ onClose });
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Guest Details' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('cancelling a stay', () => {
  it('asks first, then cancels', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel stay' }));
    expect(screen.getByText(/won’t send Test Guest anything more about this stay/)).toBeInTheDocument();
    expect(actions.onSetCancelled).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel stay' })); });
    expect(actions.onSetCancelled).toHaveBeenCalledWith(true);
  });

  it('keeps the stay when the host changes their mind', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel stay' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep stay' }));
    expect(actions.onSetCancelled).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Guest Details' })).toBeInTheDocument();
  });

  it('offers no send for a cancelled stay, and lets the host restore it', async () => {
    show({ order: { status: 'cancelled' } });
    expect(screen.getByText('Stay cancelled')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Send invite|Resend invite/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel stay' })).not.toBeInTheDocument();
    expect(screen.queryByText('Guest’s stay help link')).not.toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Restore stay' })); });
    expect(actions.onSetCancelled).toHaveBeenCalledWith(false);
  });
});

describe('deleting a guest', () => {
  it('is offered only where the page allows it', () => {
    show({ withActions: { onDelete: undefined } });
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
  });

  it('says what goes, what stays, and that it can’t be undone', async () => {
    show({ withActions: { hasNotes: true } });
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.getByRole('heading', { name: 'Delete Test Guest?' })).toBeInTheDocument();
    expect(screen.getByText(/removes Test Guest’s details, this stay and its message history/)).toHaveTextContent('It can’t be undone.');
    expect(screen.getByText('What they wrote to you stays in your inbox.')).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Delete' })); });
    expect(actions.onDelete).toHaveBeenCalledTimes(1);
  });

  it('keeps a returning guest’s other stays', () => {
    show({ withActions: { otherStays: 2 } });
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.getByText(/Test Guest’s other 2 stays are kept/)).toBeInTheDocument();
    expect(screen.queryByText(/What they wrote/)).not.toBeInTheDocument();
  });

  it('says so when the delete fails, and keeps the guest on screen', async () => {
    actions.onDelete.mockRejectedValue(new Error('We couldn’t delete this guest. Please try again.'));
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Delete' })); });
    expect(screen.getByRole('alert')).toHaveTextContent('We couldn’t delete this guest.');
  });
});

it('offers only Delete for a help-page guest, who was never messaged', () => {
  show({ request: { status: 'private_feedback', origin: 'qr' }, customer: { firstName: 'Guest', lastName: '', email: null } });
  const group = screen.getByRole('group', { name: 'Change this stay' });
  expect(within(group).queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
  expect(within(group).queryByRole('button', { name: 'Cancel stay' })).not.toBeInTheDocument();
  expect(within(group).getByRole('button', { name: 'Delete' })).toBeInTheDocument();
  expect(screen.queryByText(/No email or phone/)).not.toBeInTheDocument();
  // Saved as "Guest" with no name given, which isn't a name to put in a sentence.
  fireEvent.click(within(group).getByRole('button', { name: 'Delete' }));
  expect(screen.getByRole('heading', { name: 'Delete this guest?' })).toBeInTheDocument();
  expect(screen.getByText(/removes this guest’s details/)).toBeInTheDocument();
});

it('shows no changes where the page passes none', () => {
  show({ withActions: false });
  expect(screen.queryByRole('group', { name: 'Change this stay' })).not.toBeInTheDocument();
  expect(screen.queryByText(/Use Edit to add one/)).not.toBeInTheDocument();
});
