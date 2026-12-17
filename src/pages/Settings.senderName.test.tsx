import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import SettingsPage from './Settings';

const fixture = vi.hoisted(() => ({ state: {} as any, toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: 'admin', session: { user: { email: 'admin@example.invalid' } } }) }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => fixture.state }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ toast: fixture.toast }) }));
vi.mock('../components/settings/AppearanceSettings', () => ({ AppearanceSettings: () => null }));

const approval = (state: string, over: object = {}) =>
  ({ senderApproval: { senderName: 'Loft 22', propertyName: 'Gransäng Loft House', state, ...over } });
const renderWith = (location: Record<string, unknown>, subscriptionStatus = 'active') => {
  fixture.state = {
    locations: [{ id: 'a', name: 'Gransäng Loft House', timezone: 'Europe/Stockholm', googlePlaceUrl: '',
      preferredSendHour: 10, enableEmail: true, enableSms: true, midstayEnabled: true, midstayDay: 2,
      checkinSchedule: null, ...location }],
    activeLocationId: 'a', orders: [], customers: [], reviewRequests: [], feedbacks: [], digestSetting: null,
    updateLocationSettings: vi.fn(async () => {}), subscriptionStatus,
  };
  render(<MemoryRouter initialEntries={['/settings']}><SettingsPage /></MemoryRouter>);
};

const field = () => within(screen.getByRole('region', { name: 'How guests reach you' })).getByLabelText('Text sender name');

it('says texts come from ReviewSail until the host chooses a name, with one as an example', () => {
  renderWith({});
  expect(field()).toHaveValue('');
  expect(field()).toHaveAttribute('placeholder', 'Example: Gransang');
  expect(screen.getByText(/Texts come from “ReviewSail”/)).toBeInTheDocument();
});

it('says a new name is checked before it is used', () => {
  renderWith({});
  fireEvent.change(field(), { target: { value: 'Loft 22' } });
  expect(screen.getByText(/ReviewSail checks “Loft 22” before it’s used/)).toBeInTheDocument();
});

it('says where a saved name stands', () => {
  for (const [location, words] of [
    [approval('waiting'), /Waiting for ReviewSail to approve “Loft 22”.*Until then.*“ReviewSail”/],
    [approval('refused'), /couldn’t approve “Loft 22”.*“ReviewSail”/],
    [approval('approved'), /Guests see “Loft 22” as the sender/],
    // An answer about another name or an earlier property name doesn't count.
    [approval('approved', { senderName: 'PostNord' }), /Waiting for ReviewSail/],
    [approval('approved', { propertyName: 'Old name' }), /Waiting for ReviewSail/],
  ] as const) {
    renderWith({ smsSenderName: 'Loft 22', ...location });
    expect(screen.getByText(words)).toBeInTheDocument();
    cleanup();
  }
});

it('says on a trial that texts need a paid plan, and what guests get instead', () => {
  renderWith({ smsSenderName: 'Loft 22', ...approval('waiting') }, 'trialing');
  expect(screen.getByText(/Texts start with the paid plan.*email instead.*only a phone number/)).toBeInTheDocument();
  expect(screen.queryByText(/Waiting for ReviewSail/)).not.toBeInTheDocument();
  expect(screen.getByText(/ReviewSail checks “Loft 22” once you’re on the paid plan/)).toBeInTheDocument();
});

it('refuses a review link that is not Google’s', async () => {
  renderWith({});
  fireEvent.change(screen.getByPlaceholderText('https://g.page/r/.../review'), { target: { value: 'https://evil.example/login' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Settings' }));
  await Promise.resolve();
  expect(fixture.state.updateLocationSettings).not.toHaveBeenCalled();
  expect(fixture.toast.error).toHaveBeenCalledWith(expect.stringMatching(/isn't a Google link/));
});

it('shows the stored sender name', () => {
  renderWith({ smsSenderName: 'Loft 22' });
  expect(field()).toHaveValue('Loft 22');
});

it('saves a valid sender name with the other settings', async () => {
  renderWith({});
  fireEvent.change(field(), { target: { value: 'Loft 22' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Settings' }));
  await vi.waitFor(() => expect(fixture.state.updateLocationSettings)
    .toHaveBeenCalledWith('a', expect.objectContaining({ smsSenderName: 'Loft 22' })));
});

it('explains and refuses a name phones cannot show', async () => {
  renderWith({});
  fireEvent.change(field(), { target: { value: 'Gransäng Loft' } });
  expect(screen.getByText('Use up to 11 plain letters, digits or spaces, with no å, ä or ö.')).toBeInTheDocument();
  expect(field()).toHaveAttribute('aria-invalid', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Save Settings' }));
  await Promise.resolve();
  expect(fixture.state.updateLocationSettings).not.toHaveBeenCalled();
});

it('hides the sender name while texts are off', () => {
  renderWith({ enableSms: false });
  expect(screen.queryByLabelText('Text sender name')).not.toBeInTheDocument();
});

it('warns a trial host who turned emails off that nobody hears from them', () => {
  renderWith({ enableEmail: false }, 'trialing');
  expect(screen.getByText(/Texts start with the paid plan.*Turn on emails, or guests get nothing during the free trial/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('switch', { name: 'Email' }));
  expect(screen.getByText(/guests get an email instead/)).toBeInTheDocument();
});
