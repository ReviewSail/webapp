import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Guests from './Guests';
import { ToastProvider } from '../components/ui/Toast';

const fixture = vi.hoisted(() => ({ state: {} as any }));
vi.mock('../integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('../context/ReviewSailContext', async importOriginal => ({ ...(await importOriginal<object>()), useReviewSail: () => fixture.state }));
const show = () => render(<MemoryRouter><ToastProvider><Guests /></ToastProvider></MemoryRouter>);

beforeEach(() => {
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
