import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import SettingsPage from './Settings';

const fixture = vi.hoisted(() => ({ state: {} as any, remove: vi.fn() }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: 'admin', session: { user: { email: 'admin@example.invalid' } } }) }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => fixture.state }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('../components/settings/AppearanceSettings', () => ({ AppearanceSettings: () => null }));

const stay = (id: string, locationId: string) => ({ id, customerId: 'c', locationId, checkoutDate: '2026-12-13', status: 'pending' });

beforeEach(() => {
  toast.success.mockReset();
  fixture.remove.mockReset().mockResolvedValue(undefined);
  fixture.state = {
    locations: [
      { id: 'a', name: 'Harbour Inn', timezone: 'UTC', googlePlaceUrl: '', publicHelpSlug: 'harbour-inn' },
      { id: 'b', name: 'Lake Cabin', timezone: 'UTC', googlePlaceUrl: '', publicHelpSlug: 'lake-cabin' },
    ],
    // Lake Cabin is open: deleting applies to the open property.
    activeLocationId: 'b',
    orders: [stay('s1', 'b'), stay('s2', 'b'), stay('s3', 'b'), stay('s4', 'a')],
    customers: [], reviewRequests: [], feedbacks: [], digestSetting: null,
    updateLocationSettings: vi.fn(), setActiveLocationId: vi.fn(), deleteLocation: fixture.remove,
  };
  render(<MemoryRouter><SettingsPage /></MemoryRouter>);
});

it('asks before deleting a property, and says what goes with it', () => {
  fireEvent.click(screen.getByRole('button', { name: 'Delete this property' }));
  expect(fixture.remove).not.toHaveBeenCalled();
  expect(screen.getByText('Delete Lake Cabin?')).toBeVisible();
  // Harbour Inn's stay is not counted: only this property's three go.
  expect(screen.getByText(/its 3 stays and their message history/)).toBeVisible();
  expect(screen.getByText(/It can’t be undone\./)).toBeVisible();
});

it('deletes the property once the host confirms', async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Delete this property' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(fixture.remove).toHaveBeenCalledWith('b'));
  expect(toast.success).toHaveBeenCalledWith('Deleted Lake Cabin.');
});

it('keeps the property when the host changes their mind', () => {
  fireEvent.click(screen.getByRole('button', { name: 'Delete this property' }));
  fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
  expect(fixture.remove).not.toHaveBeenCalled();
  expect(screen.queryByText(/It can’t be undone\./)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Delete this property' })).toBeVisible();
});
