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

it('splits the property settings into plain groups, in the order of a stay', () => {
  const headings = screen.getAllByRole('heading', { level: 3 }).map(h => h.textContent);
  expect(headings).toEqual(['Your property', 'During the stay', 'After checkout', 'How guests reach you']);
});

it('puts each setting in the group you would look for it in', () => {
  expect(within(group('Your property')).getByLabelText('Google Review Link')).toBeInTheDocument();
  expect(within(group('Your property')).getByLabelText('Property Timezone')).toBeInTheDocument();
  expect(within(group('During the stay')).getByRole('region', { name: 'Guest check-ins' })).toBeInTheDocument();
  expect(within(group('After checkout')).getByLabelText('Usual checkout time')).toBeInTheDocument();
  expect(within(group('After checkout')).getByRole('slider', { name: 'Second message time' })).toBeInTheDocument();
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

it('ticks the older check-in, says what it sends, and how to switch', () => {
  const older = screen.getByRole('radio', { name: 'Older check-in' });
  expect(older).toBeChecked();
  expect(older).toHaveAccessibleDescription('The day after arrival at 10 am, asking how the stay is going');
  expect(screen.queryByText(/\(current\)/)).not.toBeInTheDocument();
  expect(screen.getByText('This property uses the older check-in')).toBeVisible();
  // The newer choices come first; the older one is the exception, below them.
  const both = screen.getByRole('radio', { name: /^Both/ });
  expect(both.compareDocumentPosition(older) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('drops the note once a newer check-in is picked, and keeps the way back', () => {
  fireEvent.click(screen.getByRole('radio', { name: /^Both/ }));
  expect(screen.queryByText('This property uses the older check-in')).not.toBeInTheDocument();
  expect(screen.getByRole('radio', { name: 'Older check-in' })).not.toBeChecked();
});

it('keeps the printed guest help code with how guests reach you', () => {
  // It moved here from Add guests: it isn't a way to add a guest.
  expect(within(group('How guests reach you')).getByRole('heading', { name: 'Guest help link' })).toBeInTheDocument();
});
