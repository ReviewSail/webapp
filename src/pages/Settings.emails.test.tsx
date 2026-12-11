import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import SettingsPage from './Settings';

const fixture = vi.hoisted(() => ({ state: {} as any, save: vi.fn() }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: 'admin', session: { user: { email: 'admin@example.invalid' } } }) }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => fixture.state }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../components/settings/AppearanceSettings', () => ({ AppearanceSettings: () => null }));
// Problem alerts have their own tests.
vi.mock('../components/dashboard/OwnerFeedbackAlerts', () => ({ OwnerFeedbackAlerts: () => null }));

beforeEach(() => {
  fixture.save.mockReset().mockResolvedValue(undefined);
  fixture.state = {
    locations: [{ id: 'a', name: 'Test property', timezone: 'UTC', googlePlaceUrl: '' }],
    activeLocationId: 'a', orders: [], customers: [], reviewRequests: [], feedbacks: [],
    digestSetting: { enabled: true, frequency: 'weekly' }, updateDigestSetting: fixture.save,
  };
  render(<MemoryRouter initialEntries={['/settings?tab=digest']}><SettingsPage /></MemoryRouter>);
});

it('calls the summary email what it is, with a named switch', () => {
  expect(screen.getByRole('heading', { name: 'Summary email' })).toBeVisible();
  expect(screen.queryByText(/Digest/)).not.toBeInTheDocument();
  const toggle = screen.getByRole('switch', { name: 'Summary email' });
  expect(toggle).toHaveAttribute('aria-checked', 'true');
  expect(screen.getByText('On: you get it every week.')).toBeVisible();
  fireEvent.click(toggle);
  expect(fixture.save).toHaveBeenCalledWith('weekly', false);
  expect(screen.getByRole('switch', { name: 'Summary email' })).toHaveAttribute('aria-checked', 'false');
  expect(screen.getByText('Off. You won’t get summary emails.')).toBeVisible();
});

it('marks the chosen frequency', () => {
  expect(screen.getByRole('button', { name: 'Weekly' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Monthly' }));
  expect(fixture.save).toHaveBeenCalledWith('monthly', true);
  expect(screen.getByRole('button', { name: 'Monthly' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('On: you get it every month.')).toBeVisible();
});
