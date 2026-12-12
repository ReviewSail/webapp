import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from 'vitest';
import SettingsPage from './Settings';
import { maySwitchProperty } from '../lib/propertySwitchGuard';

const fixture = vi.hoisted(() => ({ state: {} as any }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: 'admin', session: { user: { email: 'admin@example.invalid' } } }) }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => fixture.state }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../components/settings/AppearanceSettings', () => ({ AppearanceSettings: () => null }));

let confirm: MockInstance<typeof window.confirm>;
beforeEach(() => {
  confirm = vi.spyOn(window, 'confirm');
  fixture.state = {
    locations: [
      { id: 'a', name: 'Harbour Inn', timezone: 'UTC', googlePlaceUrl: '', midstayEnabled: true, checkinSchedule: 'both' },
      { id: 'b', name: 'Lake Cabin', timezone: 'UTC', googlePlaceUrl: '' },
    ],
    activeLocationId: 'a', orders: [], customers: [], reviewRequests: [], feedbacks: [], digestSetting: null,
    updateLocationSettings: vi.fn(), setActiveLocationId: vi.fn(),
  };
});
afterEach(() => confirm.mockRestore());

const page = () => render(<MemoryRouter><SettingsPage /></MemoryRouter>);
const change = () => fireEvent.click(screen.getByRole('radio', { name: /^Arrival day/ }));

it('lets another property open without asking when nothing is unsaved', () => {
  page();
  expect(maySwitchProperty()).toBe(true);
  expect(confirm).not.toHaveBeenCalled();
});

it('asks before another property opens over unsaved changes, and stays put on no', () => {
  page();
  change();
  confirm.mockReturnValue(false);
  expect(maySwitchProperty()).toBe(false);
  expect(confirm).toHaveBeenCalledWith('You have unsaved changes to Harbour Inn. Switch property without saving them?');
});

it('lets the switch go ahead when the host agrees to drop the changes', () => {
  page();
  change();
  confirm.mockReturnValue(true);
  expect(maySwitchProperty()).toBe(true);
});

it('stops asking once the settings page is left', () => {
  const { unmount } = page();
  change();
  unmount();
  expect(maySwitchProperty()).toBe(true);
  expect(confirm).not.toHaveBeenCalled();
});
