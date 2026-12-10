import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
  toast.error.mockReset();
  fixture.state = { locations: [{ id: 'a', name: 'Test property', timezone: 'UTC', googlePlaceUrl: '', preferredSendHour: 10 }], activeLocationId: 'a', orders: [], customers: [], reviewRequests: [], feedbacks: [], digestSetting: null, updateLocationSettings: fixture.save };
});
it.each([['UTC', ''], ['US/Eastern', 'US']])('shows the stored time zone %s and saves it as it is', async (timezone, country) => {
  fixture.state.locations[0].timezone = timezone;
  render(<MemoryRouter><SettingsPage /></MemoryRouter>);
  expect(screen.getByLabelText('Country')).toHaveValue(country);
  fireEvent.click(screen.getByRole('button', { name: 'Save Settings' }));
  await waitFor(() => expect(fixture.save).toHaveBeenCalledWith('a', expect.objectContaining({ timezone })));
});
it('shows the new property’s country when the selected property changes', async () => {
  const view = render(<MemoryRouter><SettingsPage /></MemoryRouter>);
  fixture.state = { ...fixture.state, activeLocationId: 'b', locations: [...fixture.state.locations, { id: 'b', name: 'Second property', timezone: 'US/Pacific' }] };
  view.rerender(<MemoryRouter><SettingsPage /></MemoryRouter>);
  await waitFor(() => expect(screen.getByLabelText('Country')).toHaveValue('US'));
  expect(screen.getByLabelText('Time zone')).toHaveValue('America/Los_Angeles');
});
it('never fills in the host’s own time zone for a property without one', async () => {
  fixture.state.locations[0].timezone = undefined;
  render(<MemoryRouter><SettingsPage /></MemoryRouter>);
  expect(screen.getByLabelText('Country')).toHaveValue('');
  fireEvent.click(screen.getByRole('button', { name: 'Save Settings' }));
  await waitFor(() => expect(fixture.save).toHaveBeenCalledWith('a', expect.objectContaining({ timezone: 'UTC' })));
});
it('waits for the time zone before saving a country that has several', async () => {
  fixture.state.locations[0].timezone = 'Europe/Stockholm';
  render(<MemoryRouter><SettingsPage /></MemoryRouter>);
  fireEvent.change(screen.getByLabelText('Country'), { target: { value: 'US' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Settings' }));
  expect(toast.error).toHaveBeenCalledWith('Choose the time zone the property is in.');
  expect(fixture.save).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Time zone'), { target: { value: 'America/Chicago' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Settings' }));
  await waitFor(() => expect(fixture.save).toHaveBeenCalledWith('a', expect.objectContaining({ timezone: 'America/Chicago' })));
});
