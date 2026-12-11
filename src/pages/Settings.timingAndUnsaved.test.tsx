import { fireEvent, render, screen } from '@testing-library/react';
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
      enableEmail: true, enableSms: false, midstayEnabled: true, midstayDay: 2, checkinSchedule: 'both',
      usualArrival: '16:00', usualCheckout: '11:00' }],
    activeLocationId: 'a', orders: [], customers: [], reviewRequests: [], feedbacks: [], digestSetting: null,
    updateLocationSettings: vi.fn(),
  };
  render(<MemoryRouter initialEntries={['/settings']}><SettingsPage /></MemoryRouter>);
});

/** Clicks an in-app link; true if the click got through to navigate. */
const followLink = (href: string) => {
  const link = document.body.appendChild(Object.assign(document.createElement('a'), { href }));
  let reached = false;
  // Stands in for the router: notes the click arrived, and keeps jsdom from navigating.
  const router = (e: Event) => { reached = true; e.preventDefault(); };
  window.addEventListener('click', router);
  fireEvent.click(link);
  window.removeEventListener('click', router);
  link.remove();
  return reached;
};

const leaving = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

it('names the send hour for the message it times, with its window', () => {
  // Templates calls it the "Reminder text"; the slider uses the same name.
  expect(screen.getByRole('slider', { name: 'Reminder time' })).toHaveValue('10');
  expect(screen.queryByText(/Preferred send hour/)).not.toBeInTheDocument();
  expect(screen.getByText('The reminder goes out between 10:00 and 14:00. So does a “How was your stay?” message that can’t go on checkout day.')).toBeVisible();
});

it('keeps the reminder to daytime, so it never reaches a guest at night', () => {
  // Every other message goes between 09:00 and 20:00; the reminder's window is 4 hours.
  const slider = screen.getByRole('slider', { name: 'Reminder time' });
  expect(slider).toHaveAttribute('min', '9');
  expect(slider).toHaveAttribute('max', '16');
  fireEvent.change(slider, { target: { value: '16' } });
  expect(screen.getByText(/between 16:00 and 20:00\./)).toBeVisible();
});

it('says nothing about saving until something changes', () => {
  expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
  expect(leaving()).toBe(false);
});

it('flags unsaved changes beside the save button and before the page is left', () => {
  fireEvent.click(screen.getByRole('radio', { name: /^Arrival day/ }));
  expect(screen.getByText('Unsaved changes')).toBeVisible();
  expect(leaving()).toBe(true);
});

it('stops flagging once the change is undone', () => {
  fireEvent.click(screen.getByRole('radio', { name: /^Arrival day/ }));
  fireEvent.click(screen.getByRole('radio', { name: /^Both/ }));
  expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
  expect(leaving()).toBe(false);
});

it('asks before a link elsewhere in the app drops unsaved changes', () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  expect(followLink('/guests')).toBe(true);
  expect(confirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('radio', { name: /^Arrival day/ }));
  expect(followLink('/guests')).toBe(false);
  expect(confirm).toHaveBeenCalledWith('You have unsaved changes. Leave without saving them?');
  confirm.mockReturnValue(true);
  expect(followLink('/guests')).toBe(true);
  confirm.mockRestore();
});
