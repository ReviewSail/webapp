import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import SettingsPage from './Settings';
const fixture = vi.hoisted(() => ({ state: {} as any, error: vi.fn() }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: 'admin', session: { user: { email: 'admin@example.invalid' } } }) }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => fixture.state }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: fixture.error } }) }));
vi.mock('../components/settings/AppearanceSettings', () => ({ AppearanceSettings: () => null }));
beforeEach(() => {
  fixture.state = { locations: [{ id: 'a', name: 'Test property', timezone: 'UTC', googlePlaceUrl: '', preferredSendHour: 10 }], activeLocationId: 'a', orders: [], customers: [], reviewRequests: [], feedbacks: [], digestSetting: null, updateLocationSettings: vi.fn(), addLocation: vi.fn(async () => null), setActiveLocationId: vi.fn() };
  fixture.error.mockReset();
});
it('opens the new-property form, ready to type, when the top bar menu asks', () => {
  render(<MemoryRouter initialEntries={['/settings?tab=locations&add=property']}><SettingsPage /></MemoryRouter>);
  expect(screen.getByRole('heading', { name: 'Add a property' })).toBeVisible();
  expect(screen.getByLabelText('Property name')).toHaveFocus();
});
it('keeps the form closed otherwise', () => {
  render(<MemoryRouter initialEntries={['/settings?tab=locations']}><SettingsPage /></MemoryRouter>);
  expect(screen.queryByRole('heading', { name: 'Add a property' })).not.toBeInTheDocument();
});
const add = (name: string, link: string) => {
  render(<MemoryRouter initialEntries={['/settings?tab=locations&add=property']}><SettingsPage /></MemoryRouter>);
  fireEvent.change(screen.getByLabelText('Property name'), { target: { value: name } });
  fireEvent.change(screen.getByLabelText('Google review link (optional)'), { target: { value: link } });
  fireEvent.click(screen.getByRole('button', { name: 'Add property' }));
};
it.each([
  ['Win at evil.example', '', /web address/],
  ['Sea Inn', 'https://evil.example/login', /isn't a Google link/],
])('refuses %s with link %j, and says why', async (name, link, why) => {
  add(name, link);
  await waitFor(() => expect(fixture.error).toHaveBeenCalledWith(expect.stringMatching(why)));
  expect(fixture.state.addLocation).not.toHaveBeenCalled();
});
it('stores a pasted Place ID as a link, and says when adding fails', async () => {
  add('Sea Inn', 'ChIJJ-BGbwoFWkYRU1tNih_tq3c');
  await waitFor(() => expect(fixture.state.addLocation).toHaveBeenCalledWith('Sea Inn', 'https://search.google.com/local/writereview?placeid=ChIJJ-BGbwoFWkYRU1tNih_tq3c'));
  await waitFor(() => expect(fixture.error).toHaveBeenCalledWith(expect.stringMatching(/Couldn’t add/)));
});
