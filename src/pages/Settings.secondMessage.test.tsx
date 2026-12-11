import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
  const name = googlePlaceUrl ? 'Google review text' : 'Reminder text';
  fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }));
  return screen.getByLabelText(name);
};
const step = (name: string) => within(screen.getByRole('region', { name }));

beforeEach(() => { fixture.state = {}; fixture.save.mockReset().mockResolvedValue(undefined); });

it('shows the Google request, and says who gets it and when, where there is a link', () => {
  const field = show('https://maps.app.goo.gl/abc');

  expect(field).toHaveValue('Hi {firstName}, help the next guest: review {locationName} on Google Maps: {reviewLink} Stop texts: {stopLink}');
  const google = step('Google review request');
  expect(google.getByText('The next morning, if they haven’t opened Google')).toBeInTheDocument();
  expect(google.getByText(/Hi Anna, help the next guest: review Test property on Google Maps:/)).toBeInTheDocument();
  expect(google.getByText('Email: “Help the next guest”, with a button to review you on Google Maps.')).toBeInTheDocument();
  expect(within(screen.getByRole('group', { name: 'Add to Google review text' })).getByRole('button', { name: 'Google Maps link' })).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Reminder' })).not.toBeInTheDocument();
});

it('keeps the reminder wording where there is no link', () => {
  expect(show('')).toHaveValue(reminderNow);
  const reminder = step('Reminder');
  expect(reminder.getByText('3 days later, if they haven’t answered')).toBeInTheDocument();
  expect(reminder.getByText('Email: the “How was your stay?” email again, as a reminder.')).toBeInTheDocument();
});

it("never replaces the owner's own wording", () => {
  expect(show('https://maps.app.goo.gl/abc', 'Hej! {reviewLink}')).toHaveValue('Hej! {reviewLink}');
});

it('says the first message goes on checkout day', () => {
  show('https://maps.app.goo.gl/abc');
  expect(step('“How was your stay?”').getByText('Checkout day, 3 hours after checkout')).toBeInTheDocument();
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
    fireEvent.click(screen.getByRole('button', { name: 'Edit Check-in message' }));
    return screen.getByLabelText('Check-in message');
  };
  it('starts with the standard wording and says ReviewSail adds the link', () => {
    expect(open()).toHaveValue('Hi {firstName}! {question} Need anything? Ask your host.');
    expect(screen.getByText(/ReviewSail adds the link to reach you/)).toBeInTheDocument();
  });
  it('shows and saves the host’s own wording, and only that', async () => {
    const field = open({ checkinText: 'Hej {firstName}!' });
    expect(field).toHaveValue('Hej {firstName}!');
    fireEvent.change(field, { target: { value: 'Hej {firstName}! {question}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fixture.save).toHaveBeenCalledWith('a', { checkinText: 'Hej {firstName}! {question}' }));
  });
});

it('names each message as the rest of the app does, and shows no code words until one is opened', () => {
  property({ googlePlaceUrl: '' });
  render(<MemoryRouter initialEntries={['/settings?tab=templates']}><SettingsPage /></MemoryRouter>);
  expect(screen.queryByText(/{firstName}|{reviewLink}|Variables:|Day-N|[Tt]emplate/)).not.toBeInTheDocument();
  for (const name of ['Check-in message', '“How was your stay?” email', '“How was your stay?” text', 'Reminder text']) {
    fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }));
    expect(screen.getByLabelText(name)).toBeInTheDocument();
  }
});

it('puts a guest’s first name where the cursor is, from a plain button', () => {
  const field = show('', 'Hello  thanks') as HTMLTextAreaElement;
  field.setSelectionRange(6, 6);
  fireEvent.click(within(screen.getByRole('group', { name: 'Add to Reminder text' })).getByRole('button', { name: 'Guest’s first name' }));
  expect(field).toHaveValue('Hello {firstName} thanks');
});

it('says how many texts a message counts as while it is open', () => {
  show('', 'Hi {firstName}, thanks for staying.');
  expect(screen.getAllByText(/Fits in one text/).length).toBeGreaterThan(0);
  cleanup();
  show('', 'Hi {firstName}, ' + 'thanks for staying with us, we hope you enjoyed it. '.repeat(4));
  expect(screen.getAllByText('Counts as 2 texts, so each one costs twice as much to send.').length).toBeGreaterThan(0);
  expect(screen.queryByText(/segment/i)).not.toBeInTheDocument();
});
