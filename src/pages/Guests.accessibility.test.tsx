import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Guests from './Guests';

const fixture = vi.hoisted(() => ({ state: {} as any }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => fixture.state }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }) }));

describe('Guests keyboard and accessible names', () => {
  beforeEach(() => {
    fixture.state = {
      activeLocationId: 'home',
      locations: [{ id: 'home', name: 'Test property', enableEmail: true, enableSms: false }],
      customers: [{ id: 'guest-1', firstName: 'Test', lastName: 'Guest', email: 'test@example.invalid', phone: null }],
      orders: [{ id: 'stay-1', customerId: 'guest-1', locationId: 'home', status: 'completed' }],
      reviewRequests: [{ id: 'request-1', orderId: 'stay-1', status: 'sent', sentAt: '2026-12-01T12:00:00Z' }],
      messageEvents: [],
      triggerSingleResend: vi.fn(),
    };
  });

  it('labels search and distinguishes row detail actions by guest', () => {
    render(<MemoryRouter><Guests /></MemoryRouter>);
    expect(screen.getByRole('searchbox', { name: 'Search guests' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'View details for Test Guest, test@example.invalid' })).toBeVisible();
  });
});
