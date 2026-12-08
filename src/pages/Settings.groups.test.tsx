import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import SettingsPage from './Settings';

const fixture = vi.hoisted(() => ({ state: {} as any }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: 'admin', session: { user: { email: 'admin@example.invalid' } } }) }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => fixture.state }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../components/settings/AppearanceSettings', () => ({ AppearanceSettings: () => null }));

beforeEach(() => {
  fixture.state = {
    locations: [{ id: 'a', name: 'Test property', timezone: 'Europe/Stockholm', googlePlaceUrl: '', preferredSendHour: 10,
      enableEmail: true, enableSms: false, midstayEnabled: true, midstayDay: 2, checkinSchedule: null }],
    activeLocationId: 'a', orders: [], customers: [], reviewRequests: [], feedbacks: [], digestSetting: null,
    updateLocationSettings: vi.fn(),
  };
  render(<MemoryRouter initialEntries={['/settings']}><SettingsPage /></MemoryRouter>);
});

const group = (name: string) => screen.getByRole('region', { name });

it('splits the property settings into three plain groups, in order', () => {
  const headings = screen.getAllByRole('heading', { level: 3 }).map(h => h.textContent);
  expect(headings).toEqual(['Your property', 'When messages go', 'How guests reach you']);
});

it('puts each setting in the group you would look for it in', () => {
  expect(within(group('Your property')).getByLabelText('Google Review Link')).toBeInTheDocument();
  expect(within(group('When messages go')).getByLabelText('Property Timezone')).toBeInTheDocument();
  expect(within(group('When messages go')).getByLabelText('Usual checkout time')).toBeInTheDocument();
  expect(within(group('When messages go')).getByRole('region', { name: 'Guest check-ins' })).toBeInTheDocument();
  expect(within(group('How guests reach you')).getByRole('switch', { name: 'Email' })).toHaveAttribute('aria-checked', 'true');
  expect(within(group('How guests reach you')).getByRole('switch', { name: 'Text messages (SMS)' })).toHaveAttribute('aria-checked', 'false');
  expect(within(group('How guests reach you')).getByLabelText('Your contact email')).toBeInTheDocument();
});

it('keeps adding a property out of the way, below the settings', () => {
  expect(screen.queryByLabelText('Property name')).not.toBeInTheDocument();
  const add = screen.getByRole('button', { name: 'Add another property' });
  expect(group('How guests reach you').compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(add);
  expect(screen.getByLabelText('Property name')).toBeVisible();
});

it('shows the current check-in schedule as the ticked choice', () => {
  expect(screen.getByRole('radio', { name: 'Day 2 at 10 am (current)' })).toBeChecked();
  expect(screen.queryByText(/Choose a new schedule below to switch/)).not.toBeInTheDocument();
});
