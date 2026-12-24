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
    locations: [{ id: 'a', name: 'Test property', timezone: 'UTC', googlePlaceUrl: '', preferredSendHour: 10, publicHelpSlug: 'test-property', mapsDone: false }],
    activeLocationId: 'a', orders: [], customers: [], reviewRequests: [], feedbacks: [], digestSetting: null, updateLocationSettings: fixture.save,
  };
});
const page = (at = '/settings?tab=locations') => render(<MemoryRouter initialEntries={[at]}><SettingsPage /></MemoryRouter>);
const maps = () => within(screen.getByRole('region', { name: 'Get found on maps' }));

it('saves the tick with the other settings', async () => {
  page();
  expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
  fireEvent.click(maps().getByRole('checkbox', { name: /I’m done with maps/ }));
  expect(screen.getByText('Unsaved changes')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
  await waitFor(() => expect(fixture.save).toHaveBeenCalledWith('a', expect.objectContaining({ mapsDone: true })));
});

it('shows the saved tick', () => {
  Object.assign(fixture.state.locations[0], { mapsDone: true });
  page();
  expect(maps().getByRole('checkbox', { name: /I’m done with maps/ })).toBeChecked();
  expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
});

it('sees from the review link that the place is on Google Maps', () => {
  page();
  expect(maps().getByRole('heading', { name: 'Start with Google Maps' })).toBeVisible();
  fireEvent.change(screen.getByPlaceholderText('https://g.page/r/.../review'), { target: { value: 'https://g.page/r/example/review' } });
  expect(maps().getByRole('heading', { name: 'You’re on Google Maps' })).toBeVisible();
  fireEvent.change(screen.getByPlaceholderText('https://g.page/r/.../review'), { target: { value: 'not a link' } });
  expect(maps().getByRole('heading', { name: 'Start with Google Maps' })).toBeVisible();
});

it('opens at the maps step from the Overview’s reminder, and nowhere else', () => {
  page('/settings?tab=locations#maps');
  expect(scrolled).toHaveBeenCalledWith('Get found on maps');
  scrolled.mockReset();
  page();
  expect(scrolled).not.toHaveBeenCalled();
});
