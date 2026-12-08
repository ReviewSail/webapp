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

const standard = 'Hi {firstName}, still keen to hear how your stay at {locationName} went: {reviewLink} Reply STOP to opt out';
const show = (googlePlaceUrl: string, smsReminderText = standard) => {
  fixture.state = {
    locations: [{ id: 'a', name: 'Test property', timezone: 'UTC', googlePlaceUrl, smsReminderText }],
    activeLocationId: 'a', orders: [], customers: [], reviewRequests: [], feedbacks: [], digestSetting: null,
  };
  render(<MemoryRouter initialEntries={['/settings?tab=templates']}><SettingsPage /></MemoryRouter>);
  return screen.getByLabelText('Second text message');
};

beforeEach(() => { fixture.state = {}; });

it('shows the Google wording and says every guest gets it, where there is a link', () => {
  const field = show('https://maps.app.goo.gl/abc');

  expect(field).toHaveValue('Hi {firstName}, help the next guest: review {locationName} on Google Maps: {reviewLink} Reply STOP to opt out');
  expect(screen.getByText(/2 days after the first message, to every guest/)).toBeInTheDocument();
  expect(screen.getByText(/\{reviewLink\} opens Google Maps/)).toBeInTheDocument();
});

it('keeps the reminder wording where there is no link', () => {
  expect(show('')).toHaveValue(standard);
  expect(screen.getByText(/3 days later if the guest hasn't responded/)).toBeInTheDocument();
});

it("never replaces the owner's own wording", () => {
  expect(show('https://maps.app.goo.gl/abc', 'Hej! {reviewLink}')).toHaveValue('Hej! {reviewLink}');
});
