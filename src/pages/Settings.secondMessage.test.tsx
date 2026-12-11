import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsPage from './Settings';

const fixture = vi.hoisted(() => ({ state: {} as any, save: vi.fn() }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: 'admin', session: { user: { email: 'admin@example.invalid' } } }) }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => fixture.state }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../components/settings/AppearanceSettings', () => ({ AppearanceSettings: () => null }));

// An older standard wording, still stored for some properties; shown as today's.
const standard = 'Hi {firstName}, still keen to hear how your stay at {locationName} went: {reviewLink} Reply STOP to opt out';
const reminderNow = "Hi {firstName}, we'd still love to hear how your stay at {locationName} went: {reviewLink} Stop texts via the link";
const property = (extra: object = {}) => {
  fixture.state = {
    locations: [{ id: 'a', name: 'Test property', timezone: 'UTC', googlePlaceUrl: '', smsReminderText: standard, ...extra }],
    activeLocationId: 'a', orders: [], customers: [], reviewRequests: [], feedbacks: [], digestSetting: null,
    updateLocationSettings: fixture.save,
  };
};
const show = (googlePlaceUrl: string, smsReminderText = standard) => {
  property({ googlePlaceUrl, smsReminderText });
  render(<MemoryRouter initialEntries={['/settings?tab=templates']}><SettingsPage /></MemoryRouter>);
  return screen.getByLabelText('Reminder text');
};

beforeEach(() => { fixture.state = {}; fixture.save.mockReset().mockResolvedValue(undefined); });

it('shows the Google wording and says every guest gets it, where there is a link', () => {
  const field = show('https://maps.app.goo.gl/abc');

  expect(field).toHaveValue('Hi {firstName}, help the next guest: review {locationName} on Google Maps: {reviewLink} Stop texts: {stopLink}');
  expect(screen.getByText('Sent the next morning to guests who haven’t opened Google yet. {reviewLink} opens Google Maps.')).toBeInTheDocument();
});

it('keeps the reminder wording where there is no link', () => {
  expect(show('')).toHaveValue(reminderNow);
  expect(screen.getByText(/3 days later if the guest hasn't responded/)).toBeInTheDocument();
});

it("never replaces the owner's own wording", () => {
  expect(show('https://maps.app.goo.gl/abc', 'Hej! {reviewLink}')).toHaveValue('Hej! {reviewLink}');
});

it('says the first message goes on checkout day', () => {
  show('https://maps.app.goo.gl/abc');
  expect(screen.getByText('Sent on checkout day, 3 hours after checkout.')).toBeInTheDocument();
});

describe('the usual checkout time', () => {
  const open = () => render(<MemoryRouter initialEntries={['/settings']}><SettingsPage /></MemoryRouter>);

  it('starts at 11:00 and is saved with the property', async () => {
    property(); open();
    const field = screen.getByLabelText('Usual checkout time');
    expect(field).toHaveValue('11:00');
    fireEvent.change(field, { target: { value: '10:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Settings' }));
    await waitFor(() => expect(fixture.save).toHaveBeenCalledWith('a', expect.objectContaining({ usualCheckout: '10:30' })));
  });

  it('shows the time already saved', () => {
    property({ usualCheckout: '12:00' }); open();
    expect(screen.getByLabelText('Usual checkout time')).toHaveValue('12:00');
  });
});

describe('the check-in message', () => {
  const open = (extra: object = {}) => {
    property(extra);
    render(<MemoryRouter initialEntries={['/settings?tab=templates']}><SettingsPage /></MemoryRouter>);
    return screen.getByLabelText('Check-in message');
  };
  it('starts with the standard wording and says ReviewSail adds the link', () => {
    expect(open()).toHaveValue('Hi {firstName}! {question} If you need anything at {locationName}, your host is a tap away.');
    expect(screen.getByText(/ReviewSail adds the link to reach you/)).toBeInTheDocument();
  });
  it('shows and saves the host’s own wording', async () => {
    const field = open({ checkinText: 'Hej {firstName}!' });
    expect(field).toHaveValue('Hej {firstName}!');
    fireEvent.change(field, { target: { value: 'Hej {firstName}! {question}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save messages' }));
    await waitFor(() => expect(fixture.save).toHaveBeenCalledWith('a', expect.objectContaining({ checkinText: 'Hej {firstName}! {question}' })));
  });
});

it('names each message as the rest of the app does, without code words', () => {
  show('');
  for (const name of ['Check-in message', '“How was your stay?” email', '“How was your stay?” text', 'Reminder text']) {
    expect(screen.getByLabelText(name)).toBeInTheDocument();
  }
  expect(screen.queryByText(/Variables:|Day-N|[Tt]emplate/)).not.toBeInTheDocument();
});

it('puts a guest’s first name where the cursor is, from a plain button', () => {
  const field = show('', 'Hello  thanks') as HTMLTextAreaElement;
  field.setSelectionRange(6, 6);
  fireEvent.click(within(screen.getByRole('group', { name: 'Add to Reminder text' })).getByRole('button', { name: 'Guest’s first name' }));
  expect(field).toHaveValue('Hello {firstName} thanks');
});

it('says how many texts a message counts as', () => {
  show('', 'Hi {firstName}, thanks for staying.');
  expect(screen.getAllByText(/Fits in one text/).length).toBeGreaterThan(0);
  show('', 'Hi {firstName}, ' + 'thanks for staying with us, we hope you enjoyed it. '.repeat(4));
  expect(screen.getAllByText('Counts as 2 texts, so each one costs twice as much to send.').length).toBeGreaterThan(0);
  expect(screen.queryByText(/segment/i)).not.toBeInTheDocument();
});
