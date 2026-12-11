import { render, screen } from '@testing-library/react';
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
  fixture.state = { locations: [{ id: 'a', name: 'Test property', timezone: 'UTC', googlePlaceUrl: '', preferredSendHour: 10 }], activeLocationId: 'a', orders: [], customers: [], reviewRequests: [], feedbacks: [], digestSetting: null, updateLocationSettings: vi.fn() };
});
it('opens the new-property form, ready to type, when the top bar menu asks', () => {
  render(<MemoryRouter initialEntries={['/settings?tab=locations&add=property']}><SettingsPage /></MemoryRouter>);
  expect(screen.getByRole('heading', { name: 'Add a property' })).toBeVisible();
  expect(screen.getByLabelText('Property name')).toHaveFocus();
});
it('keeps the form closed otherwise', () => {
  render(<MemoryRouter initialEntries={['/settings?tab=locations']}><SettingsPage /></MemoryRouter>);
  expect(screen.queryByRole('heading', { name: 'Add a property' })).not.toBeInTheDocument();
});
