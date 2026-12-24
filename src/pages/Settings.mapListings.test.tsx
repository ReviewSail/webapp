import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import SettingsPage from './Settings';
const fixture = vi.hoisted(() => ({ state: {} as any, save: vi.fn() }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: 'admin', session: { user: { email: 'admin@example.invalid' } } }) }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => fixture.state }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../components/settings/AppearanceSettings', () => ({ AppearanceSettings: () => null }));
const scrolled = vi.fn();
beforeEach(() => {
  scrolled.mockReset();
  Element.prototype.scrollIntoView = function () { scrolled(this.getAttribute('aria-label')); };
  fixture.save.mockReset().mockResolvedValue(undefined);
  fixture.state = {
    locations: [{ id: 'a', name: 'Test property', timezone: 'UTC', googlePlaceUrl: '', preferredSendHour: 10, publicHelpSlug: 'test-property', placeKind: null, mapsDone: false }],
    activeLocationId: 'a', orders: [], customers: [], reviewRequests: [], feedbacks: [], digestSetting: null, updateLocationSettings: fixture.save,
  };
});
const page = (at = '/settings?tab=locations') => render(<MemoryRouter initialEntries={[at]}><SettingsPage /></MemoryRouter>);
const maps = () => within(screen.getByRole('region', { name: 'Get found on maps' }));

it('saves the kind of place and the tick with the other settings', async () => {
  page();
  expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
  fireEvent.click(maps().getByRole('radio', { name: 'A guesthouse or hotel' }));
  fireEvent.click(maps().getByRole('checkbox', { name: /My place is listed/ }));
  expect(screen.getByText('Unsaved changes')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
  await waitFor(() => expect(fixture.save).toHaveBeenCalledWith('a', expect.objectContaining({ placeKind: 'lodging', mapsDone: true })));
});

it('shows the saved answer', () => {
  Object.assign(fixture.state.locations[0], { placeKind: 'lodging', mapsDone: true });
  page();
  expect(maps().getByRole('radio', { name: 'A guesthouse or hotel' })).toBeChecked();
  expect(maps().getByRole('checkbox', { name: /My place is listed/ })).toBeChecked();
  expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
});

it('opens at the maps step from the Overview’s reminder, and nowhere else', () => {
  page('/settings?tab=locations#maps');
  expect(scrolled).toHaveBeenCalledWith('Get found on maps');
  scrolled.mockReset();
  page();
  expect(scrolled).not.toHaveBeenCalled();
});
