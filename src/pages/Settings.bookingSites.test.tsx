import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import SettingsPage from './Settings';
const fixture = vi.hoisted(() => ({ state: {} as any, save: vi.fn() }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: 'admin', session: { user: { email: 'admin@example.invalid' } } }) }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => fixture.state }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('../components/settings/AppearanceSettings', () => ({ AppearanceSettings: () => null }));
beforeEach(() => {
  fixture.save.mockReset().mockResolvedValue(undefined);
  fixture.state = {
    locations: [{ id: 'a', name: 'Test property', timezone: 'UTC', googlePlaceUrl: '', preferredSendHour: 10, publicHelpSlug: 'test-property', bookingSites: null }],
    activeLocationId: 'a', orders: [], customers: [], reviewRequests: [], feedbacks: [], digestSetting: null, updateLocationSettings: fixture.save,
  };
});
const page = () => render(<MemoryRouter><SettingsPage /></MemoryRouter>);
const question = () => screen.getByRole('group', { name: 'Where do your guests book?' });

it('asks where guests book with the property, and saves the answer with the rest', async () => {
  page();
  expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
  fireEvent.click(within(question()).getByRole('checkbox', { name: /Booking\.com/ }));
  expect(screen.getByText('Unsaved changes')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Save Settings' }));
  await waitFor(() => expect(fixture.save).toHaveBeenCalledWith('a', expect.objectContaining({ bookingSites: ['booking_com'] })));
});

it('shows a saved answer, and counts unticking back to it as no change', () => {
  fixture.state.locations[0].bookingSites = ['direct', 'airbnb'];
  page();
  expect(within(question()).getByRole('checkbox', { name: /Airbnb/ })).toBeChecked();
  expect(within(question()).getByRole('checkbox', { name: /Direct/ })).toBeChecked();
  expect(within(question()).getByRole('checkbox', { name: /Booking\.com/ })).not.toBeChecked();
  const other = within(question()).getByRole('checkbox', { name: /Other sites/ });
  fireEvent.click(other);
  expect(screen.getByText('Unsaved changes')).toBeVisible();
  fireEvent.click(other);
  expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
});

it('drops the help poster’s Airbnb line once the host unticks Airbnb', () => {
  fixture.state.locations[0].bookingSites = ['airbnb', 'direct'];
  page();
  expect(screen.getByText(/Don’t share this link in Airbnb messages\./)).toBeInTheDocument();
  fireEvent.click(within(question()).getByRole('checkbox', { name: /Airbnb/ }));
  expect(screen.queryByText(/Don’t share this link in Airbnb messages\./)).not.toBeInTheDocument();
});
