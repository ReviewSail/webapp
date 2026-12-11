import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import SettingsPage from './Settings';

const fixture = vi.hoisted(() => ({ state: {} as any, save: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: 'admin', session: { user: { email: 'admin@example.invalid' } } }) }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => fixture.state }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('../components/settings/AppearanceSettings', () => ({ AppearanceSettings: () => null }));
// Problem alerts have their own tests.
vi.mock('../components/dashboard/OwnerFeedbackAlerts', () => ({ OwnerFeedbackAlerts: () => <h3>Problem alerts</h3> }));

const open = (digestSetting: object | null = { enabled: true, frequency: 'weekly' }) => {
  fixture.state = {
    locations: [{ id: 'a', name: 'Test property', timezone: 'UTC', googlePlaceUrl: '' }],
    activeLocationId: 'a', orders: [], customers: [], reviewRequests: [], feedbacks: [],
    digestSetting, updateDigestSetting: fixture.save,
  };
  render(<MemoryRouter initialEntries={['/settings?tab=digest']}><SettingsPage /></MemoryRouter>);
};
const summary = () => screen.getByRole('switch', { name: 'Summary email' });

beforeEach(() => {
  fixture.save.mockReset().mockResolvedValue(undefined);
  toast.error.mockReset();
});

it('names the two emails, in one card, and where they go', () => {
  open();
  expect(screen.getByRole('heading', { level: 2, name: 'Emails to you' })).toBeVisible();
  expect(screen.getByText(/^Sent to/)).toHaveTextContent('Sent to admin@example.invalid, your sign-in email. Guests never get these.');
  expect(screen.getAllByRole('heading', { level: 3 }).map(h => h.textContent)).toEqual(['Problem alerts', 'Summary email']);
  expect(screen.queryByText(/Digest/)).not.toBeInTheDocument();
});

it('says what the summary is for, beside its switch', () => {
  open();
  expect(summary()).toHaveAttribute('aria-checked', 'true');
  expect(summary()).toHaveAccessibleDescription('How guests rated their stays, for each property.');
});

it('turns the summary off, and hides how often it comes', () => {
  open();
  fireEvent.click(summary());
  expect(fixture.save).toHaveBeenCalledWith('weekly', false);
  expect(summary()).toHaveAttribute('aria-checked', 'false');
  expect(screen.queryByRole('group', { name: 'How often' })).not.toBeInTheDocument();
});

it('marks the chosen frequency, and saves a change', () => {
  open();
  expect(screen.getByRole('button', { name: 'Weekly' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Monthly' }));
  expect(fixture.save).toHaveBeenCalledWith('monthly', true);
  expect(screen.getByRole('button', { name: 'Monthly' })).toHaveAttribute('aria-pressed', 'true');
});

it('puts the switch back and says so when the change can’t be saved', async () => {
  fixture.save.mockRejectedValueOnce(new Error('Network down'));
  open();
  fireEvent.click(summary());
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Network down'));
  expect(summary()).toHaveAttribute('aria-checked', 'true');
});

it('starts on, weekly, before anything is saved', () => {
  open(null);
  expect(summary()).toHaveAttribute('aria-checked', 'true');
  expect(screen.getByRole('button', { name: 'Weekly' })).toHaveAttribute('aria-pressed', 'true');
});
