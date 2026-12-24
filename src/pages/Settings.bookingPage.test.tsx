import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

const PAGE = 'https://www.booking.com/hotel/se/loft.html';
beforeEach(() => {
  toast.error.mockReset();
  fixture.save.mockReset().mockResolvedValue(undefined);
  fixture.state = {
    locations: [{ id: 'a', name: 'Loft', timezone: 'UTC', googlePlaceUrl: '', preferredSendHour: 10, publicHelpSlug: 'loft', bookingSites: ['booking_com'], bookingPageUrl: '' }],
    activeLocationId: 'a', orders: [], customers: [], reviewRequests: [], feedbacks: [], digestSetting: null, updateLocationSettings: fixture.save,
  };
});
const page = (at = '/settings') => render(<MemoryRouter initialEntries={[at]}><SettingsPage /></MemoryRouter>);
const field = () => screen.queryByLabelText('Your page on Booking.com (optional)') as HTMLInputElement;
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));

it('saves the page without what Booking.com adds to the address', async () => {
  page();
  fireEvent.change(field(), { target: { value: `${PAGE}?aid=304142` } });
  expect(screen.getByText('Unsaved changes')).toBeVisible();
  save();
  await waitFor(() => expect(fixture.save).toHaveBeenCalledWith('a', expect.objectContaining({ bookingPageUrl: PAGE })));
});

it('says which address it needs, and saves nothing until it has it', () => {
  page();
  fireEvent.change(field(), { target: { value: 'https://www.booking.com/Share-abc' } });
  expect(screen.getByText(/It looks like booking\.com\/hotel\//)).toBeVisible();
  save();
  expect(toast.error).toHaveBeenCalled();
  expect(fixture.save).not.toHaveBeenCalled();
});

it('is only there for a property that takes guests from Booking.com', async () => {
  fixture.state.locations[0].bookingPageUrl = PAGE;
  page();
  fireEvent.change(field(), { target: { value: 'nonsense' } });
  const sites = screen.getByRole('group', { name: 'Where do your guests book?' });
  fireEvent.click(within(sites).getByRole('checkbox', { name: /Direct/ }));
  fireEvent.click(within(sites).getByRole('checkbox', { name: /Booking\.com/ }));
  expect(field()).toBeNull();
  save();
  await waitFor(() => expect(fixture.save).toHaveBeenCalled());
  expect(fixture.save.mock.calls[0][1].bookingPageUrl).toBe(PAGE);
});

it('is where Review replies sends the host', () => {
  Element.prototype.scrollIntoView = vi.fn();
  page('/settings?tab=locations#booking-page');
  expect(field()).toHaveFocus();
});
