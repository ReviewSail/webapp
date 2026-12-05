import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import SettingsPage from './Settings';
import { TIMEZONES } from '../lib/timezones';
const fixture = vi.hoisted(() => ({ state: {} as any, save: vi.fn() }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: 'admin', session: { user: { email: 'admin@example.invalid' } } }) }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => fixture.state }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../components/settings/AppearanceSettings', () => ({ AppearanceSettings: () => null }));
beforeEach(() => {
  fixture.save.mockReset().mockResolvedValue(undefined);
  fixture.state = { locations: [{ id: 'a', name: 'Test property', timezone: 'UTC', googlePlaceUrl: '', preferredSendHour: 10 }], activeLocationId: 'a', orders: [], customers: [], reviewRequests: [], feedbacks: [], digestSetting: null, updateLocationSettings: fixture.save };
});
it('always offers UTC alongside the runtime timezone list', () => {
  expect(TIMEZONES).toContain('UTC');
  expect(TIMEZONES.filter(zone => zone === 'UTC')).toHaveLength(1);
});
it.each(['UTC', 'US/Eastern'])('displays and saves the actual stored timezone %s', async timezone => {
  fixture.state.locations[0].timezone = timezone;
  render(<MemoryRouter><SettingsPage /></MemoryRouter>);
  expect(screen.getByLabelText('Property Timezone')).toHaveValue(timezone);
  fireEvent.click(screen.getByRole('button', { name: 'Save Settings' }));
  await waitFor(() => expect(fixture.save).toHaveBeenCalledWith('a', expect.objectContaining({ timezone })));
});
it('updates the displayed timezone when the selected property changes', async () => {
  const view = render(<MemoryRouter><SettingsPage /></MemoryRouter>);
  fixture.state = { ...fixture.state, activeLocationId: 'b', locations: [...fixture.state.locations, { id: 'b', name: 'Second property', timezone: 'US/Pacific' }] };
  view.rerender(<MemoryRouter><SettingsPage /></MemoryRouter>);
  await waitFor(() => expect(screen.getByLabelText('Property Timezone')).toHaveValue('US/Pacific'));
});

it('provides accessible names and states for location, send-time, and channel controls', () => {
  render(<MemoryRouter><SettingsPage /></MemoryRouter>);
  expect(screen.getByLabelText('Location Name')).toBeInTheDocument();
  expect(screen.getByLabelText('Google Place URL (optional)')).toBeInTheDocument();
  expect(screen.getByLabelText('Google Review Link')).toBeInTheDocument();
  expect(screen.getByLabelText(/Preferred Send Hour/)).toHaveAttribute('type', 'range');
  expect(screen.getByLabelText('Host contact email')).toHaveAttribute('type', 'email');
  expect(screen.getByRole('switch', { name: 'Email' })).toHaveAttribute('aria-checked', 'true');
  expect(screen.getByRole('switch', { name: 'SMS' })).toHaveAttribute('aria-checked', 'true');
  fireEvent.click(screen.getByRole('switch', { name: 'Email' }));
  expect(screen.getByRole('switch', { name: 'Email' })).toHaveAttribute('aria-checked', 'false');
});

it('labels template fields and exposes digest toggle and selected frequency', () => {
  render(<MemoryRouter><SettingsPage /></MemoryRouter>);
  fireEvent.click(screen.getByRole('tab', { name: 'Templates' }));
  expect(screen.getByLabelText('Email Template')).toBeInTheDocument();
  expect(screen.getByLabelText('SMS Template')).toBeInTheDocument();
  expect(screen.getByLabelText('SMS Reminder Template')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Digest' }));
  expect(screen.getByRole('switch', { name: 'Digest Enabled' })).toHaveAttribute('aria-checked', 'true');
  expect(screen.getByRole('button', { name: 'Weekly' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Monthly' })).toHaveAttribute('aria-pressed', 'false');
});
