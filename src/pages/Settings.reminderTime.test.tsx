import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import SettingsPage from './Settings';

const fixture = vi.hoisted(() => ({ state: {} as any }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: 'admin', session: { user: { email: 'admin@example.invalid' } } }) }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => fixture.state }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../components/settings/AppearanceSettings', () => ({ AppearanceSettings: () => null }));

it('shows a night-time hour saved before the limit as it is, until the host picks a daytime one', () => {
  fixture.state = {
    locations: [{ id: 'a', name: 'Test property', timezone: 'Europe/Stockholm', googlePlaceUrl: '', preferredSendHour: 21,
      enableEmail: true, enableSms: false, midstayEnabled: true, midstayDay: 2, checkinSchedule: 'both',
      usualArrival: '16:00', usualCheckout: '11:00' }],
    activeLocationId: 'a', orders: [], customers: [], reviewRequests: [], feedbacks: [], digestSetting: null,
    updateLocationSettings: vi.fn(),
  };
  render(<MemoryRouter initialEntries={['/settings']}><SettingsPage /></MemoryRouter>);
  expect(screen.getByText('Reminder time · 21:00')).toBeVisible();
  expect(screen.getByText(/between 21:00 and midnight\./)).toBeVisible();
  expect(screen.getByText('That’s at night. Move the slider to a daytime hour.')).toBeVisible();
  // Showing it is not a change; only the host's own move is.
  expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('slider', { name: 'Reminder time' }), { target: { value: '10' } });
  expect(screen.queryByText(/That’s at night/)).not.toBeInTheDocument();
  expect(screen.getByText('Unsaved changes')).toBeVisible();
});
