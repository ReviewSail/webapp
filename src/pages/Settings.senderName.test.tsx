import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import SettingsPage from './Settings';

const fixture = vi.hoisted(() => ({ state: {} as any, toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: 'admin', session: { user: { email: 'admin@example.invalid' } } }) }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => fixture.state }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ toast: fixture.toast }) }));
vi.mock('../components/settings/AppearanceSettings', () => ({ AppearanceSettings: () => null }));

const renderWith = (location: Record<string, unknown>) => {
  fixture.state = {
    locations: [{ id: 'a', name: 'Gransäng Loft House', timezone: 'Europe/Stockholm', googlePlaceUrl: '',
      preferredSendHour: 10, enableEmail: true, enableSms: true, midstayEnabled: true, midstayDay: 2,
      checkinSchedule: null, ...location }],
    activeLocationId: 'a', orders: [], customers: [], reviewRequests: [], feedbacks: [], digestSetting: null,
    updateLocationSettings: vi.fn(async () => {}),
  };
  render(<MemoryRouter initialEntries={['/settings']}><SettingsPage /></MemoryRouter>);
};

const field = () => within(screen.getByRole('region', { name: 'How guests reach you' })).getByLabelText('Text sender name');

it('suggests a sender name made from the property name', () => {
  renderWith({});
  expect(field()).toHaveValue('');
  expect(field()).toHaveAttribute('placeholder', 'Gransang');
  expect(screen.getByText(/Guests see “Gransang” as the sender/)).toBeInTheDocument();
});

it('shows the stored sender name', () => {
  renderWith({ smsSenderName: 'Loft 22' });
  expect(field()).toHaveValue('Loft 22');
});

it('saves a valid sender name with the other settings', async () => {
  renderWith({});
  fireEvent.change(field(), { target: { value: 'Loft 22' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Settings' }));
  await vi.waitFor(() => expect(fixture.state.updateLocationSettings)
    .toHaveBeenCalledWith('a', expect.objectContaining({ smsSenderName: 'Loft 22' })));
});

it('explains and refuses a name phones cannot show', async () => {
  renderWith({});
  fireEvent.change(field(), { target: { value: 'Gransäng Loft' } });
  expect(screen.getByText('Use up to 11 plain letters, digits or spaces, with no å, ä or ö.')).toBeInTheDocument();
  expect(field()).toHaveAttribute('aria-invalid', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Save Settings' }));
  await Promise.resolve();
  expect(fixture.state.updateLocationSettings).not.toHaveBeenCalled();
});

it('hides the sender name while texts are off', () => {
  renderWith({ enableSms: false });
  expect(screen.queryByLabelText('Text sender name')).not.toBeInTheDocument();
});
