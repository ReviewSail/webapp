import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Guests from './Guests';
import { ToastProvider } from '../components/ui/Toast';

const fixture = vi.hoisted(() => ({ state: {} as any, role: 'admin' as string }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: fixture.role }) }));
vi.mock('../integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('../context/ReviewSailContext', async importOriginal => ({ ...(await importOriginal<object>()), useReviewSail: () => fixture.state }));
const show = () => render(<MemoryRouter><ToastProvider><Guests /></ToastProvider></MemoryRouter>);

beforeEach(() => {
  fixture.role = 'admin';
  fixture.state = {
    activeLocationId: 'a', locations: [{ id: 'a', timezone: 'Europe/Stockholm', enableEmail: true }],
    customers: [
      { id: 'c1', firstName: 'Test', lastName: 'Guest', email: 'test@example.com' },
      { id: 'c2', firstName: 'Guest', lastName: '', email: null },
    ],
    orders: [{ id: 'o1', locationId: 'a', customerId: 'c1', status: 'completed' }, { id: 'o2', locationId: 'a', customerId: 'c2', status: 'completed' }],
    reviewRequests: [
      { id: 'r1', orderId: 'o1', status: 'sent', sentAt: '2026-12-08T03:11:46Z' },
      { id: 'r2', orderId: 'o2', status: 'private_feedback', origin: 'qr' },
    ],
    messageEvents: [], feedbacks: [{ id: 'f', requestId: 'r2', locationId: 'a', kind: 'complaint', createdAt: '2026-12-08T02:33:30Z' }],
    triggerSingleResend: vi.fn(),
    updateGuestStay: vi.fn().mockResolvedValue(undefined),
    setStayCancelled: vi.fn().mockResolvedValue(undefined),
    deleteGuestStay: vi.fn().mockResolvedValue(undefined),
  };
});

describe('guest list in plain words', () => {
  it('shows one plain status per guest, never a database word', () => {
    show();
    expect(screen.getAllByText('Asked').length).toBeGreaterThan(0);
    // The help-page guest left 2 stars, so they show as Unhappy, not just Replied.
    expect(screen.getAllByText('Unhappy').length).toBeGreaterThan(0);
    expect(screen.queryByText('private_feedback')).not.toBeInTheDocument();
    expect(screen.queryByText('Sent')).not.toBeInTheDocument();
  });
  it('marks the host’s own test email as a test', () => {
    fixture.state.customers.push({ id: 'c3', firstName: 'Test', lastName: 'Send', email: 'owner@example.com' });
    fixture.state.orders.push({ id: 'o3', locationId: 'a', customerId: 'c3', status: 'completed', source: 'reviewsail_test' });
    fixture.state.reviewRequests.push({ id: 'r3', orderId: 'o3', status: 'sent', sentAt: '2026-12-08T04:00:00Z' });
    show();
    // One label in the phone list and one in the table.
    expect(screen.getAllByText('Your test')).toHaveLength(2);
    expect(screen.getAllByText('Test Guest').length).toBeGreaterThan(0);
  });
  it('names a guest from the help page', () => {
    show();
    expect(screen.getAllByText('Guest (from help page)').length).toBeGreaterThan(0);
  });
  it('shows times in the property’s timezone, as the Overview does', () => {
    show();
    // 03:11 UTC is 04:11 in Stockholm on 8 December.
    expect(screen.getAllByText('Dec 8, 4:11 AM').length).toBeGreaterThan(0);
    // A help-page guest has no invite, so the date of their message is shown instead of a dash.
    expect(screen.getAllByText('Dec 8, 3:33 AM').length).toBeGreaterThan(0);
  });
  it('leaves out the search box while the list is short', () => {
    show();
    expect(screen.queryByPlaceholderText(/Search by name/)).not.toBeInTheDocument();
  });
  it('lists the most recent activity first', () => {
    show();
    const names = screen.getAllByRole('listitem').map(item => item.textContent);
    expect(names[0]).toContain('Test Guest');
    expect(names[1]).toContain('Guest (from help page)');
  });
});

describe('fixing, cancelling and deleting from the guest list', () => {
  const openTestGuest = () => fireEvent.click(screen.getByRole('button', { name: 'View details for Test Guest' }));

  it('shows a cancelled stay as cancelled', () => {
    fixture.state.orders[0].status = 'cancelled';
    show();
    expect(screen.getAllByText('Stay cancelled').length).toBeGreaterThan(0);
  });

  it('lets an administrator delete a guest, then closes the panel and says so', async () => {
    show();
    openTestGuest();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Delete' })); });
    expect(fixture.state.deleteGuestStay).toHaveBeenCalledWith('c1', 'o1');
    expect(screen.queryByRole('dialog', { name: 'Guest details' })).not.toBeInTheDocument();
    expect(screen.getByText('Deleted Test Guest.')).toBeInTheDocument();
  });

  it('lets staff fix and cancel a stay, but not delete a guest', async () => {
    fixture.role = 'staff';
    show();
    openTestGuest();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel stay' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel stay' })); });
    expect(fixture.state.setStayCancelled).toHaveBeenCalledWith('o1', true);
    expect(screen.getByText('Stay cancelled. Nothing more will be sent to it.')).toBeInTheDocument();
  });

  it('tells the host how to add a missing email or phone', () => {
    render(<MemoryRouter initialEntries={['/guests?filter=contact']}><ToastProvider><Guests /></ToastProvider></MemoryRouter>);
    expect(screen.getByText(/Open one and use Edit to add theirs/)).toBeInTheDocument();
  });
});
