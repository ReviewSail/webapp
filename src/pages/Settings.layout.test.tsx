import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import SettingsPage from './Settings';

const fixture = vi.hoisted(() => ({ state: {} as any, switchTo: vi.fn() }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: 'admin', session: { user: { email: 'admin@example.invalid' } } }) }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => fixture.state }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../components/settings/AppearanceSettings', () => ({ AppearanceSettings: () => null }));

const harbour = { id: 'a', name: 'Harbour Inn', timezone: 'UTC', googlePlaceUrl: '', publicHelpSlug: 'harbour-inn',
  midstayEnabled: true, checkinSchedule: 'both', usualArrival: '16:00', usualCheckout: '11:00' };
const lake = { id: 'b', name: 'Lake Cabin', timezone: 'UTC', googlePlaceUrl: '', publicHelpSlug: 'lake-cabin' };

beforeEach(() => {
  fixture.switchTo.mockReset();
  fixture.state = {
    locations: [harbour], activeLocationId: 'a',
    orders: [], customers: [], reviewRequests: [], feedbacks: [], digestSetting: null,
    updateLocationSettings: vi.fn(), setActiveLocationId: fixture.switchTo, deleteLocation: vi.fn(),
  };
});
const page = (url = '/settings?tab=locations') => render(<MemoryRouter initialEntries={[url]}><SettingsPage /></MemoryRouter>);

it('names the property tab Property, and keeps its link', () => {
  page();
  expect(screen.getByRole('tab', { name: /Property/ })).toHaveAttribute('aria-selected', 'true');
  expect(screen.queryByRole('tab', { name: /Locations/ })).not.toBeInTheDocument();
});

it('says which property is being edited, and switches from there', () => {
  fixture.state.locations = [harbour, lake];
  page();
  const picker = screen.getByRole('combobox', { name: 'Property' });
  expect(picker).toHaveValue('a');
  expect(within(picker).getAllByRole('option').map(o => o.textContent)).toEqual(['Harbour Inn', 'Lake Cabin']);
  fireEvent.change(picker, { target: { value: 'b' } });
  expect(fixture.switchTo).toHaveBeenCalledWith('b');
});

it('shows just the name with one property', () => {
  page();
  expect(screen.queryByRole('combobox', { name: 'Property' })).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Editing Harbour Inn' })).toBeVisible();
});

it('adds a property from the header', () => {
  page();
  expect(screen.queryByLabelText('Property name')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Add a property' }));
  expect(screen.getByLabelText('Property name')).toHaveFocus();
});

it('drops the property list and the old card title', () => {
  page();
  expect(screen.queryByRole('heading', { name: 'Your properties' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Harbour Inn settings' })).not.toBeInTheDocument();
  expect(screen.queryByText('Changes apply when you choose Save Settings.')).not.toBeInTheDocument();
});

it('with no property, offers only the add form', () => {
  fixture.state.locations = [];
  fixture.state.activeLocationId = null;
  page();
  expect(screen.getByRole('heading', { name: 'Add a property' })).toBeVisible();
  expect(screen.queryByText(/^Editing/)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Delete this property' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: /Guest help link/ })).not.toBeInTheDocument();
});

it('keeps the help code out of the save area', () => {
  page();
  const save = screen.getByRole('button', { name: 'Save Settings' });
  const help = screen.getByRole('heading', { name: /Guest help link/ });
  expect(save.compareDocumentPosition(help) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Delete this property' })).toBeVisible();
});

it('tucks the check-in example away until asked', () => {
  page();
  expect(screen.queryByText(/^Example: a guest arriving Friday/)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Change the wording' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Show example' }));
  expect(screen.getByText(/^Example: a guest arriving Friday/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Change the wording' })).toBeVisible();
});

it('keeps the shorter help text', () => {
  page();
  expect(screen.getByText('Guests can open a WhatsApp chat with you. Include + and the country code.')).toBeInTheDocument();
  expect(screen.getByText(/^Sends one real request to admin@example\.invalid\. The test guest stays in your guest list\.$/)).toBeInTheDocument();
  expect(screen.queryByText('Every message goes out on the property’s local time.')).not.toBeInTheDocument();
});
