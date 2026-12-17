import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsPage from './Settings';

// Settings → Messages: what guests get, in order, filled in for an example guest.
const fixture = vi.hoisted(() => ({ state: {} as any, save: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: 'admin', session: { user: { email: 'admin@example.invalid' } } }) }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => fixture.state }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('../components/settings/AppearanceSettings', () => ({ AppearanceSettings: () => null }));

const standardText = 'Hi {firstName}, thanks for staying at {locationName}! How was it? {reviewLink} Stop texts via the link';
const standardEmail = "Hi {firstName}, thanks for staying at {locationName}! If you have a moment, we'd love to hear how it went: {reviewLink}";

const property = (extra: object = {}) => {
  fixture.state = {
    locations: [{
      id: 'a', name: 'Test property', timezone: 'UTC', googlePlaceUrl: '', checkinSchedule: 'day2',
      templateText: standardEmail, smsTemplateText: standardText, ...extra,
    }],
    activeLocationId: 'a', orders: [], customers: [], reviewRequests: [], feedbacks: [], digestSetting: null,
    updateLocationSettings: fixture.save,
  };
};
const open = (extra: object = {}, tab = 'templates') => {
  property(extra);
  return render(<MemoryRouter initialEntries={[`/settings?tab=${tab}`]}><SettingsPage /></MemoryRouter>);
};
const step = (name: string) => within(screen.getByRole('region', { name }));
const edit = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }));
  return screen.getByLabelText(name) as HTMLTextAreaElement;
};
const leaving = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

beforeEach(() => {
  fixture.save.mockReset().mockResolvedValue(undefined);
  toast.success.mockReset();
  toast.error.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe('what guests get', () => {
  it('lists the messages in the order guests get them, numbered, each with when it goes', () => {
    open();
    expect(screen.getAllByRole('heading', { level: 3 }).map(h => h.textContent)).toEqual(['Check-in', 'How was your stay?', 'Reminder']);
    expect(screen.getAllByRole('listitem').map(item => item.textContent?.charAt(0))).toEqual(['1', '2', '3']);
    expect(step('Check-in').getByText('The day after arrival, around noon')).toBeInTheDocument();
    expect(step('How was your stay?').getByText('3 hours after checkout')).toBeInTheDocument();
    expect(step('Reminder').getByText('3 days later, if they haven’t answered')).toBeInTheDocument();
  });

  it('shows each message filled in for an example guest, with the links ReviewSail adds', () => {
    open();
    expect(step('Check-in').getByText(/^Test property: Hi Anna! How was your first night\? Need anything\? Ask your host:/))
      .toHaveTextContent('reviewsail.com/r/C2mX7aTe5J Stop texts via the link');
    expect(step('How was your stay?').getByText(/^Hi Anna, thanks for staying at Test property! How was it\?/))
      .toHaveTextContent('reviewsail.com/r/K7pQ2xMa9Z Stop texts via the link');
    expect(screen.queryByText(/{\w+}/)).not.toBeInTheDocument();
  });

  it('shows the email as it reads: the words, then the button and the sign-off', () => {
    open();
    const email = step('How was your stay?');
    expect(email.getByText('Hi Anna, thanks for staying at Test property! If you have a moment, we\'d love to hear how it went.')).toBeInTheDocument();
    expect(email.getByText('Tell us about your stay')).toBeInTheDocument();
    expect(email.getByText(/Thank you,\s*Test property/)).toBeInTheDocument();
  });

  it('says “this link” where the email’s link sits mid-sentence', () => {
    open({ templateText: 'Hi {firstName}, tell us at {reviewLink} how it went.' });
    expect(step('How was your stay?').getByText('this link')).toBeInTheDocument();
  });

  it('shows texts from ReviewSail, saying which property, until a sender name is approved', () => {
    open({ smsSenderName: 'PostNord', senderApproval: { senderName: 'PostNord', propertyName: 'Test property', state: 'waiting' } });
    expect(screen.queryByText('PostNord')).not.toBeInTheDocument();
    expect(step('Check-in').getByText('ReviewSail').parentElement).toHaveTextContent('Text from ReviewSail');
    expect(step('Check-in').getByText(/^Test property: Hi Anna! How was your first night\?/)).toBeInTheDocument();
    // This one names the property itself.
    expect(step('How was your stay?').getByText(/^Hi Anna, thanks for staying at Test property! How was it/)).toBeInTheDocument();
  });

  it('says on a trial that the texts need a paid plan', () => {
    open();
    fixture.state.subscriptionStatus = 'trialing';
    cleanup();
    render(<MemoryRouter initialEntries={['/settings?tab=templates']}><SettingsPage /></MemoryRouter>);
    expect(screen.getByText(/Texts start with the paid plan/)).toBeInTheDocument();
    cleanup();
    fixture.state.subscriptionStatus = 'active';
    render(<MemoryRouter initialEntries={['/settings?tab=templates']}><SettingsPage /></MemoryRouter>);
    expect(screen.queryByText(/Texts start with the paid plan/)).not.toBeInTheDocument();
  });

  it('says when the account has reached a limit', () => {
    open();
    fixture.state.sendingLimits = { emailsToday: 30, emailsPerDay: 30, textsToday: 0, textsPerDay: 0, textsThisMonth: 0, textsPerMonth: 0 };
    cleanup();
    render(<MemoryRouter initialEntries={['/settings?tab=templates']}><SettingsPage /></MemoryRouter>);
    expect(screen.getByText('You’ve reached your email limit')).toBeInTheDocument();
  });

  it('keeps wording with a web address in it from being saved, and says why', () => {
    open();
    const field = edit('“How was your stay?” text');
    fireEvent.change(field, { target: { value: 'Pay at evil.example {reviewLink}' } });
    expect(screen.getByText(/Take out the web address/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(fixture.save).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/Take out the web address/));
    fireEvent.change(field, { target: { value: 'Thanks {firstName}! {reviewLink}' } });
    expect(screen.queryByText(/Take out the web address/)).not.toBeInTheDocument();
  });

  it('keeps a text to two at most, counting what ReviewSail adds', () => {
    open();
    const field = edit('Check-in message');
    // 2 texts hold 306 characters; the link and the stop line take some of them.
    fireEvent.change(field, { target: { value: 'a'.repeat(260) } });
    expect(screen.getByText(/Too long/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(fixture.save).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/3 texts/));
    // The same words are fine for a host who only sends emails.
    cleanup();
    open({ enableSms: false });
    fireEvent.change(edit('Check-in message'), { target: { value: 'a'.repeat(260) } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(fixture.save).toHaveBeenCalled();
  });

  it('names the sender above each text, as a phone shows it', () => {
    open({ smsSenderName: 'Gransang', senderApproval: { senderName: 'Gransang', propertyName: 'Test property', state: 'approved' } });
    for (const name of ['Check-in', 'How was your stay?', 'Reminder']) {
      expect(step(name).getByText('Gransang').parentElement).toHaveTextContent('Text from Gransang');
    }
  });

  it('says which message goes instead when the first can’t', () => {
    open();
    expect(step('How was your stay?').getByText('or, if a text can’t go')).toBeInTheDocument();
    expect(step('How was your stay?').getByText('Email')).toBeInTheDocument();
    expect(step('Reminder').getByText('The email above, again')).toBeInTheDocument();
    expect(step('Reminder').getByText('or, if an email can’t go')).toBeInTheDocument();
  });

  it('says nothing about length until a text runs long', () => {
    open();
    expect(screen.queryByText(/characters|One text|Counts as/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Swedish/)).not.toBeInTheDocument();
  });

  // Counted with links as long as the real ones. A retired, longer address
  // used to flag the standard reminder as two texts for most property names.
  it('counts the standard reminder as one text, even for a long property name', () => {
    open({ name: 'Gransang Loft House' });
    expect(step('Reminder').queryByText(/Counts as/)).not.toBeInTheDocument();
    edit('Reminder text');
    expect(step('Reminder').getByText('One text').parentElement).toHaveTextContent('One text · 134 of 160 characters');
  });

  // Two long links made it two texts; two short ones fit in one.
  it('counts the standard Google text, with both its links, as one text', () => {
    open({ name: 'Gransang Loft House', googlePlaceUrl: 'https://maps.app.goo.gl/abc' });
    expect(step('Google review request').queryByText(/Counts as/)).not.toBeInTheDocument();
    edit('Google review text');
    expect(step('Google review request').getByText('One text').parentElement).toHaveTextContent('One text · 147 of 160 characters');
  });

  it('flags a text that counts as two, without opening it', () => {
    open({ smsTemplateText: `Hi {firstName}, ${'thanks for staying with us, we hope you enjoyed it. '.repeat(3)}{reviewLink}` });
    expect(step('How was your stay?').getByText('Counts as 2 texts')).toBeInTheDocument();
  });
});

describe('editing one message', () => {
  it('opens the wording with the details to add, the count and the Swedish rule', () => {
    open();
    const field = edit('“How was your stay?” text');
    expect(field).toHaveValue(standardText);
    expect(field).toHaveFocus();
    expect(screen.getByRole('group', { name: 'Add to “How was your stay?” text' })).toBeInTheDocument();
    expect(screen.getByText('One text')).toBeInTheDocument();
    expect(screen.getByText('Guests with a Swedish number get this in Swedish.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit “How was your stay?” text' })).not.toBeInTheDocument();
  });

  it('shows the change in the preview as the host types, and that it won’t be translated', () => {
    open();
    fireEvent.change(edit('“How was your stay?” text'), { target: { value: 'Hej {firstName}! {reviewLink}' } });
    expect(step('How was your stay?').getByText(/^Test property: Hej Anna!/)).toBeInTheDocument();
    expect(screen.getByText('Your own wording is sent as written, also to Swedish numbers.')).toBeInTheDocument();
  });

  it('says what a long text costs while it is open', () => {
    open({ smsTemplateText: `Hi {firstName}, ${'thanks for staying with us, we hope you enjoyed it. '.repeat(3)}{reviewLink}` });
    edit('“How was your stay?” text');
    expect(step('How was your stay?').getByText('Counts as 2 texts').parentElement)
      .toHaveTextContent(/^Counts as 2 texts, so it costs twice as much to send · \d+ characters$/);
  });

  it('saves only the message that changed, then closes it', async () => {
    open();
    fireEvent.change(edit('“How was your stay?” text'), { target: { value: 'Hej {firstName}! {reviewLink}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fixture.save).toHaveBeenCalledWith('a', { smsTemplateText: 'Hej {firstName}! {reviewLink}' }));
    expect(toast.success).toHaveBeenCalledWith('Message saved.');
    await waitFor(() => expect(screen.queryByLabelText('“How was your stay?” text')).not.toBeInTheDocument());
  });

  it('saves the email under its own name', async () => {
    open();
    fireEvent.change(edit('“How was your stay?” email'), { target: { value: 'Hello {firstName}: {reviewLink}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fixture.save).toHaveBeenCalledWith('a', { templateText: 'Hello {firstName}: {reviewLink}' }));
  });

  it('keeps the wording open when saving fails, and says so', async () => {
    fixture.save.mockRejectedValueOnce(new Error('Network down'));
    open();
    fireEvent.change(edit('Reminder text'), { target: { value: 'Still there? {reviewLink}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Network down'));
    expect(screen.getByLabelText('Reminder text')).toHaveValue('Still there? {reviewLink}');
  });

  it('refuses a check-in with a detail it can’t fill in', () => {
    open();
    fireEvent.change(edit('Check-in message'), { target: { value: 'Hi {firstName}, see {reviewLink}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(toast.error).toHaveBeenCalledWith('The check-in can only use {firstName}, {locationName} and {question}. Remove {reviewLink}.');
    expect(fixture.save).not.toHaveBeenCalled();
  });

  it('drops the change on Cancel', () => {
    open();
    fireEvent.change(edit('Reminder text'), { target: { value: 'Changed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Reminder text')).not.toBeInTheDocument();
    expect(edit('Reminder text')).not.toHaveValue('Changed');
    expect(fixture.save).not.toHaveBeenCalled();
  });

  it('puts the standard wording back, which Swedish numbers get in Swedish', () => {
    open({ smsTemplateText: 'My own words {reviewLink}' });
    const field = edit('“How was your stay?” text');
    fireEvent.click(screen.getByRole('button', { name: 'Use standard wording' }));
    expect(field).toHaveValue(standardText);
    expect(screen.queryByRole('button', { name: 'Use standard wording' })).not.toBeInTheDocument();
  });

  it('asks before another message replaces unsaved changes', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    open();
    fireEvent.change(edit('Reminder text'), { target: { value: 'Changed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Edit Check-in message' }));
    expect(confirm).toHaveBeenCalledWith('Discard the changes you haven’t saved?');
    expect(screen.getByLabelText('Reminder text')).toHaveValue('Changed');
    expect(screen.queryByLabelText('Check-in message')).not.toBeInTheDocument();

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Check-in message' }));
    expect(screen.getByLabelText('Check-in message')).toBeInTheDocument();
    expect(screen.queryByLabelText('Reminder text')).not.toBeInTheDocument();
  });

  it('moves to another message without asking when nothing changed', () => {
    const confirm = vi.spyOn(window, 'confirm');
    open();
    edit('Reminder text');
    edit('Check-in message');
    expect(confirm).not.toHaveBeenCalled();
  });

  it('asks before the page is left with an unsaved change, and not after it is saved', async () => {
    open();
    const field = edit('Reminder text');
    expect(leaving()).toBe(false);
    fireEvent.change(field, { target: { value: 'Changed {reviewLink}' } });
    expect(leaving()).toBe(true);
    fixture.state.locations[0].smsReminderText = 'Changed {reviewLink}';
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
    expect(leaving()).toBe(false);
  });

  it('keeps an open message while the host looks at another tab', () => {
    open();
    fireEvent.change(edit('Reminder text'), { target: { value: 'Changed' } });
    fireEvent.click(screen.getByRole('tab', { name: /Property/ }));
    fireEvent.click(screen.getByRole('tab', { name: /Messages/ }));
    expect(screen.getByLabelText('Reminder text')).toHaveValue('Changed');
  });
});

describe('what is on or off', () => {
  it('says when check-ins are off, and links to where they are turned on', () => {
    open({ midstayEnabled: false });
    expect(step('Check-in').getByText(/^Off/)).toBeInTheDocument();
    fireEvent.click(step('Check-in').getByRole('button', { name: 'Turn on in Property' }));
    expect(screen.getByRole('switch', { name: 'Guest check-ins' })).toBeInTheDocument();
  });

  it('shows only email when texts are off', () => {
    open({ enableSms: false });
    expect(screen.queryByText(/Text from/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^or, /)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit “How was your stay?” text' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Reminder text' })).not.toBeInTheDocument();
    expect(step('Check-in').getByText('How’s your stay?')).toBeInTheDocument();
    expect(step('Check-in').getByText('Message your host')).toBeInTheDocument();
  });

  it('shows only texts when email is off', () => {
    open({ enableEmail: false });
    expect(screen.queryByRole('button', { name: 'Edit “How was your stay?” email' })).not.toBeInTheDocument();
    expect(screen.queryByText(/^Email$|The email above/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^or, /)).not.toBeInTheDocument();
  });

  it('warns when nothing can be sent, and still shows the wording', () => {
    open({ enableSms: false, enableEmail: false });
    expect(screen.getByText(/Email and texts are both off, so guests get no messages/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit “How was your stay?” text' })).toBeInTheDocument();
  });
});

it('opens the check-in wording from the check-in settings', () => {
  open({}, 'locations');
  fireEvent.click(screen.getByRole('button', { name: 'Change the wording' }));
  expect(screen.getByLabelText('Check-in message')).toHaveValue('Hi {firstName}! {question} Need anything? Ask your host.');
});
