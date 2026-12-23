import { channelOrder } from '../../../supabase/functions/process-reviews/textRules';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { OnboardingWizard } from './OnboardingWizard';
import { saveSetupSoFar } from '../../lib/setupFocus';
import type { Location } from '../../context/ReviewSailContext';
const mock = vi.hoisted(() => ({ state: {} as any, role: 'admin', update: vi.fn(), complete: vi.fn(), sendTest: vi.fn(), subscribe: vi.fn(), portal: vi.fn(), leave: vi.fn(), rpc: vi.fn() }));
vi.mock('../../integrations/supabase/client', () => ({ supabase: { rpc: mock.rpc } }));
vi.mock('../../context/ReviewSailContext', () => ({ useReviewSail: () => ({ ...mock.state, updateLocationSettings: mock.update, completeOnboarding: mock.complete, sendTestReviewRequest: mock.sendTest, subscribe: mock.subscribe, openBillingPortal: mock.portal }) }));
vi.mock('../../lib/redirect', () => ({ leaveForCheckout: mock.leave }));
vi.mock('../../lib/timezones', async importOriginal => ({ ...await importOriginal<typeof import('../../lib/timezones')>(), browserTimezone: () => 'Europe/Stockholm' }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ role: mock.role, accountId: 'acct-1', session: { user: { email: 'owner@example.com' } } }) }));
const property: Location = { id: 'a', name: 'Main Location', timezone: 'America/Los_Angeles', googlePlaceUrl: '', onboardingComplete: false, preferredSendHour: 10, enableEmail: true, enableSms: false, midstayEnabled: true, checkinSchedule: 'both', usualArrival: '16:00', midstayDay: 2, recoveryEmail: '' };
function Path() { return <output>{useLocation().pathname}</output>; }
const content = (path = '/dashboard') => <MemoryRouter initialEntries={[path]}><OnboardingWizard /><Path /></MemoryRouter>;
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); mock.role = 'admin'; mock.state = { activeLocationId: 'a', locations: [{ ...property }], subscriptionStatus: 'active' }; mock.subscribe.mockReset().mockResolvedValue({ success: true, url: 'https://checkout.example/session' }); mock.portal.mockReset().mockResolvedValue({ success: true, url: 'https://billing.example/portal' }); mock.leave.mockReset(); mock.update.mockReset().mockResolvedValue(undefined); mock.complete.mockReset().mockResolvedValue(undefined); mock.sendTest.mockReset().mockResolvedValue({ success: true }); mock.rpc.mockReset().mockImplementation(async (_name: string, args: { p_enabled: boolean; p_account_id: string }) => ({ data: { enabled: args.p_enabled, accountId: args.p_account_id }, error: null })); });
const atStep = (step: string) => { mock.state.locations[0] = { ...property, name: 'Harbour Inn', googlePlaceUrl: 'https://g.page/r/example/review' }; localStorage.setItem('reviewsail:setup:v1:a', step); };
const atBookings = () => atStep('4');
const next = () => fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
const preview = () => screen.getByRole('complementary', { name: 'What your guest sees' });
const readyFor = () => sessionStorage.getItem('reviewsail:setup-ready:v1');

describe('property setup', () => {
  it('saves the persisted timezone and resumes after a reload', async () => {
    const view = render(content());
    expect(screen.getByLabelText('Country')).toHaveValue('US');
    expect(screen.getByLabelText('Time zone')).toHaveValue('America/Los_Angeles');
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    fireEvent.change(screen.getByLabelText('Email guests can reply to'), {target:{value:'host@example.com'}});
    next();
    await screen.findByRole('heading', { name: 'Add your Google review link' });
    expect(mock.update).toHaveBeenCalledWith('a', { name: 'Harbour Inn', timezone: 'America/Los_Angeles', recoveryEmail:'host@example.com' });
    view.unmount(); atStep('2'); mock.state.locations[0].googlePlaceUrl = ''; render(content());
    expect(screen.getByLabelText('Google review link')).toBeVisible();
  });
  it('discards form values when switching properties', () => {
    const view = render(content());
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Unsaved A' } });
    mock.state = { activeLocationId: 'b', locations: [{ ...property, id: 'b', timezone: 'Europe/London' }] };
    view.rerender(content());
    expect(screen.getByLabelText('Property name')).toHaveValue('');
    expect(screen.getByLabelText('Country')).toHaveValue('GB');
  });
  it('rejects an invalid link without writing it', async () => {
    atStep('2'); mock.state.locations[0].googlePlaceUrl = ''; render(content());
    fireEvent.change(screen.getByLabelText('Google review link'), { target: { value: 'not a link' } });
    next();
    expect(await screen.findByRole('alert')).toHaveTextContent('That doesn\'t look like a link. Paste the full URL, starting with https://');
    expect(mock.update).not.toHaveBeenCalled();
  });
  it('refuses another site’s link, and says what to paste', async () => {
    atStep('2'); mock.state.locations[0].googlePlaceUrl = ''; render(content());
    fireEvent.change(screen.getByLabelText('Google review link'), { target: { value: 'https://evil.example/google.com/maps' } });
    next();
    expect(await screen.findByRole('alert')).toHaveTextContent('That isn\'t a Google link. Paste your Google review link or Place ID.');
    expect(mock.update).not.toHaveBeenCalled();
  });
  it('refuses a property name with a web address in it, beside the name', async () => {
    render(content());
    const name = screen.getByLabelText('Property name');
    fireEvent.change(name, { target: { value: 'Win at evil.example' } });
    next();
    expect(await screen.findByRole('alert')).toHaveTextContent('web address');
    expect(name).toHaveFocus();
    expect(mock.update).not.toHaveBeenCalled();
  });
  it('does not offer staff a form they cannot save', () => {
    mock.role = 'staff'; render(content());
    expect(screen.queryByLabelText('Property name')).not.toBeInTheDocument();
    expect(screen.getByText(/administrator needs to finish/)).toBeVisible();
  });
  it('asks where a new property is instead of taking the host’s own time zone', async () => {
    // The host's device says Stockholm (mocked above); the property could be anywhere.
    mock.state.locations[0].timezone = 'UTC'; render(content());
    expect(screen.getByLabelText('Country')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    next();
    expect(await screen.findByText('Choose the country the property is in.')).toBeVisible();
    expect(mock.update).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Country'), { target: { value: 'US' } });
    fireEvent.change(screen.getByLabelText('Time zone'), { target: { value: 'America/New_York' } });
    next();
    await waitFor(() => expect(mock.update).toHaveBeenCalledWith('a', expect.objectContaining({ timezone: 'America/New_York' })));
  });
  it('waits for the time zone in a country that has several', async () => {
    render(content());
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    fireEvent.change(screen.getByLabelText('Country'), { target: { value: 'ES' } });
    next();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Choose the time zone the property is in.'));
    expect(mock.update).not.toHaveBeenCalled();
  });
  it('asks only what step 1 needs: no arrival time, and the contact email filled in', async () => {
    render(content());
    expect(screen.queryByLabelText(/Usual arrival time/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Email guests can reply to')).toHaveValue('owner@example.com');
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    next();
    await waitFor(() => expect(mock.update).toHaveBeenCalledWith('a', { name: 'Harbour Inn', timezone: 'America/Los_Angeles', recoveryEmail: 'owner@example.com' }));
  });
  it('puts the cursor on a missing name, says why beside it, and clears it once typed', async () => {
    render(content());
    next();
    const name = screen.getByLabelText('Property name');
    await waitFor(() => expect(name).toHaveFocus());
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAccessibleDescription('Enter the property name your guests will recognise.');
    expect(screen.getByLabelText('Country')).not.toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(name, { target: { value: 'Harbour Inn' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(name).not.toHaveAttribute('aria-invalid', 'true');
  });
  it('points at the country, not the name, when the country is missing', async () => {
    mock.state.locations[0].timezone = 'UTC'; render(content());
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    next();
    const country = screen.getByLabelText('Country');
    await waitFor(() => expect(country).toHaveFocus());
    expect(country).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Property name')).not.toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(country, { target: { value: 'SE' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
  it('keeps a contact email the host saved before', () => {
    mock.state.locations[0].recoveryEmail = 'host@example.com'; render(content());
    expect(screen.getByLabelText('Email guests can reply to')).toHaveValue('host@example.com');
  });
  it('restarts a plan that ended from the last step', async () => {
    atBookings(); mock.state.subscriptionStatus = 'canceled'; mock.state.hasStripePlan = true; render(content());
    fireEvent.click(screen.getByRole('button', { name: 'Restart plan' }));
    await waitFor(() => expect(mock.leave).toHaveBeenCalledWith('https://checkout.example/session'));
  });
  it('leaves setup open while the host is paying, and finishes it once they have', async () => {
    atBookings(); mock.state.subscriptionStatus = 'canceled'; mock.state.hasStripePlan = true;
    const leaving = render(content());
    fireEvent.click(screen.getByRole('button', { name: 'Restart plan' }));
    await waitFor(() => expect(mock.leave).toHaveBeenCalled());
    expect(mock.complete).not.toHaveBeenCalled();
    leaving.unmount();
    // Backed out of Stripe: the last step is still there.
    const backedOut = render(content());
    expect(screen.getByRole('button', { name: 'Restart plan' })).toBeVisible();
    expect(mock.complete).not.toHaveBeenCalled();
    backedOut.unmount();
    // Stripe sends a host here only after checkout; the plan itself can show up a little later.
    render(content('/dashboard?checkout_success=true'));
    await waitFor(() => expect(mock.complete).toHaveBeenCalledWith('a'));
    expect(mock.complete).toHaveBeenCalledTimes(1);
  });
  it('keeps the channel manager chosen before paying', async () => {
    atBookings(); mock.state.subscriptionStatus = 'canceled'; mock.state.hasStripePlan = true;
    const leaving = render(content());
    fireEvent.click(screen.getByRole('radio', { name: /channel manager/i }));
    fireEvent.change(screen.getByLabelText('Which one?'), { target: { value: 'Lodgify' } });
    fireEvent.click(screen.getByRole('button', { name: 'Restart plan' }));
    await waitFor(() => expect(mock.leave).toHaveBeenCalled());
    leaving.unmount();
    render(content('/dashboard?checkout_success=true'));
    await waitFor(() => expect(mock.complete).toHaveBeenCalled());
    expect(mock.update).toHaveBeenCalledWith('a', { channelManager: 'Lodgify' });
  });
  it('doesn’t finish setup for a host who paid from Settings before reaching the last step', async () => {
    atStep('3'); render(content('/dashboard?checkout_success=true'));
    await act(async () => {});
    expect(mock.complete).not.toHaveBeenCalled();
  });
  it('keeps the host on the last step when checkout cannot start', async () => {
    atBookings(); mock.state.subscriptionStatus = 'canceled'; mock.state.hasStripePlan = true;
    mock.subscribe.mockResolvedValue({ success: false, error: 'Checkout is unavailable right now.' });
    render(content()); fireEvent.click(screen.getByRole('button', { name: 'Restart plan' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Checkout is unavailable right now.');
    expect(mock.complete).not.toHaveBeenCalled();
    expect(mock.leave).not.toHaveBeenCalled();
  });
});

describe('the four steps', () => {
  it('say where the host is', async () => {
    render(content());
    expect(screen.getByText('Step 1 of 4: Your property')).toBeVisible();
    expect(screen.getByRole('progressbar', { name: 'Setup progress' })).toHaveAttribute('aria-valuenow', '1');
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    next();
    expect(await screen.findByText('Step 2 of 4: Google reviews')).toBeVisible();
    expect(screen.getByRole('progressbar', { name: 'Setup progress' })).toHaveAttribute('aria-valuenow', '2');
    next();
    expect(await screen.findByText('Step 3 of 4: During the stay')).toBeVisible();
    next();
    expect(await screen.findByText('Step 4 of 4: Bookings')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByText('Step 3 of 4: During the stay')).toBeVisible();
  });
  it('open on the last one for a host who was on the old fifth', () => {
    atStep('5'); render(content());
    expect(screen.getByText('Step 4 of 4: Bookings')).toBeVisible();
  });
  it('start again at the first for a host whose property has a name but no country or email yet', () => {
    // As "Save and finish later" can leave it, opened on another device.
    mock.state.locations[0] = { ...property, name: 'Harbour Inn', timezone: 'UTC' }; render(content());
    expect(screen.getByText('Step 1 of 4: Your property')).toBeVisible();
    expect(screen.getByLabelText('Property name')).toHaveValue('Harbour Inn');
  });
  it('say why the country and the email are asked', () => {
    mock.state.locations[0].timezone = 'UTC'; render(content());
    expect(screen.getByLabelText('Country')).toHaveAccessibleDescription('So messages arrive at a sensible local time.');
    expect(screen.getByLabelText('Email guests can reply to')).toHaveAccessibleDescription('Guests also see it when they need to reach you.');
  });
  it('let the host add the Google link later, without saving a half-typed one', async () => {
    atStep('2'); mock.state.locations[0].googlePlaceUrl = ''; render(content());
    fireEvent.change(screen.getByLabelText('Google review link'), { target: { value: 'half' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add it later' }));
    expect(await screen.findByText('Step 3 of 4: During the stay')).toBeVisible();
    expect(mock.update).not.toHaveBeenCalled();
  });
  it('confirm a good Google link, and warn about one that opens the wrong page', () => {
    atStep('2'); render(content());
    expect(screen.getByText('Link added. The button is now on the guest’s page.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Add it later' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Google review link'), { target: { value: 'https://www.google.com/maps/place/Harbour' } });
    expect(screen.queryByText(/Link added/)).not.toBeInTheDocument();
    expect(screen.getByText(/not the review box/)).toBeVisible();
  });
});

describe('what the host sees their guest get', () => {
  it('fills in the message after checkout as the name is typed', () => {
    render(content());
    expect(preview()).toHaveTextContent('After checkout, your guest gets');
    expect(preview()).toHaveTextContent('Hi Anna, thanks for staying at Your property!');
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    expect(preview()).toHaveTextContent('Hi Anna, thanks for staying at Harbour Inn!');
    expect(preview()).not.toHaveTextContent('via ReviewSail');
  });
  it('puts the Google button on the guest’s page once there is a link', () => {
    atStep('2'); mock.state.locations[0].googlePlaceUrl = ''; render(content());
    expect(preview()).toHaveTextContent('Your Google button goes here');
    fireEvent.change(screen.getByLabelText('Google review link'), { target: { value: 'https://g.page/r/example/review' } });
    expect(preview()).toHaveTextContent('Review us on Google Maps');
    expect(preview()).not.toHaveTextContent('goes here');
  });
  it('shows the check-in that was chosen, or that nothing goes out', () => {
    atStep('3'); render(content());
    expect(screen.getByRole('radio', { name: 'A few hours after they arrive' })).toBeChecked();
    expect(preview()).toHaveTextContent('How are you settling in?');
    fireEvent.click(screen.getByRole('radio', { name: 'The day after they arrive' }));
    expect(preview()).toHaveTextContent('How was your first night?');
    fireEvent.click(screen.getByRole('radio', { name: 'No message during the stay' }));
    expect(preview()).toHaveTextContent('During the stay, nothing is sent');
    expect(preview()).toHaveTextContent('Their first message comes after checkout.');
    expect(preview()).not.toHaveTextContent('How’s your stay?');
  });
  it('lists every message and when it comes, on the last step', () => {
    atBookings(); mock.state.locations[0].checkinSchedule = 'arrival'; render(content());
    expect(preview()).toHaveTextContent('What each guest gets, and when');
    for (const each of ['Arrival day', 'How’s your stay?', 'Checkout day', 'How was your stay?', 'Next morning', 'Help the next guest']) expect(preview()).toHaveTextContent(each);
  });
  it('says the messages go by text or email, and that the last one tries email first', () => {
    atBookings(); mock.state.locations[0].enableSms = true; const view = render(content());
    // The sender treats "Help the next guest" and the reminder alike: both are its 'reminder' phase.
    expect(channelOrder('reminder')).toEqual(['email', 'sms']);
    expect(preview()).toHaveTextContent('Sent by text if we can text their number, otherwise by email. The last one tries email first.');
    view.unmount();
    mock.state.locations[0].googlePlaceUrl = ''; const noLink = render(content());
    expect(preview()).toHaveTextContent('otherwise by email. The last one tries email first.');
    noLink.unmount();
    // No texts for a property that has them switched off, or with nobody to message.
    mock.state.locations[0].enableSms = false; const noTexts = render(content());
    expect(preview()).not.toHaveTextContent('by text');
    noTexts.unmount();
    mock.state.locations[0].enableSms = true; mock.state.locations[0].bookingSites = ['airbnb']; render(content());
    expect(preview()).not.toHaveTextContent('by text');
  });
  it('promises the reminder instead of Google without a link', () => {
    atBookings(); mock.state.locations[0].googlePlaceUrl = ''; render(content());
    expect(preview()).toHaveTextContent('3 days later');
    expect(preview()).not.toHaveTextContent('Help the next guest');
  });
});

describe('emailing yourself the message', () => {
  const send = () => fireEvent.click(within(preview()).getByRole('button', { name: 'Email me this message' }));
  it('saves the step first, so the message carries what was typed', async () => {
    const order: string[] = [];
    mock.update.mockImplementation(async () => { order.push('save'); });
    mock.sendTest.mockImplementation(async () => { order.push('send'); return { success: true }; });
    render(content());
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    send();
    expect(await screen.findByText(/Sent to owner@example\.com/)).toBeVisible();
    expect(order).toEqual(['save', 'send']);
    expect(mock.update).toHaveBeenCalledWith('a', expect.objectContaining({ name: 'Harbour Inn' }));
    // Still on the step, with nothing finished.
    expect(screen.getByText('Step 1 of 4: Your property')).toBeVisible();
    // Another name is another message.
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour House' } });
    expect(within(preview()).getByRole('button', { name: 'Email me this message' })).toBeVisible();
  });
  it('asks for what is missing instead of sending', async () => {
    render(content()); send();
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter the property name your guests will recognise.');
    expect(mock.sendTest).not.toHaveBeenCalled();
  });
  it('says it can take a few seconds, and why it could not go', async () => {
    let finish!: (outcome: { success: boolean; error?: string }) => void;
    mock.sendTest.mockImplementation(() => new Promise(done => { finish = done; }));
    render(content());
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    send();
    expect(await screen.findByText('Sending now. It can take up to 10 seconds.')).toBeVisible();
    await act(async () => finish({ success: false, error: 'You’ve sent 3 test emails today. You can send another tomorrow.' }));
    expect(screen.getByRole('alert')).toHaveTextContent('3 test emails today');
    next();
    expect(await screen.findByText('Step 2 of 4: Google reviews')).toBeVisible();
  });
  it('is offered only where the message shown is the one that goes out', () => {
    // The test is always the message after checkout, never the check-in.
    atStep('3'); render(content());
    expect(screen.queryByRole('button', { name: 'Email me this message' })).not.toBeInTheDocument();
  });
});

describe('the check-in question', () => {
  it('saves the choice', async () => {
    atStep('3'); render(content());
    fireEvent.click(screen.getByRole('radio', { name: 'The day after they arrive' }));
    next();
    await screen.findByText('Step 4 of 4: Bookings');
    expect(mock.update).toHaveBeenCalledWith('a', { checkinSchedule: 'day2', midstayEnabled: true });
  });
  it('changes nothing for a host who keeps what they had', async () => {
    atStep('3'); mock.state.locations[0].checkinSchedule = 'day2'; render(content());
    next();
    await screen.findByText('Step 4 of 4: Bookings');
    expect(mock.update).not.toHaveBeenCalled();
  });
  it('says the time it really goes out, also after a late arrival', () => {
    atStep('3'); const view = render(content());
    expect(screen.getByRole('radio', { name: 'A few hours after they arrive' })).toHaveAccessibleDescription(/^Around 6:00 PM, 2 hours after your usual check-in time\./);
    view.unmount();
    mock.state.locations[0].usualArrival = '19:00'; render(content());
    expect(screen.getByRole('radio', { name: 'A few hours after they arrive' })).toHaveAccessibleDescription(/^At 9 AM the next day/);
  });
  it('shows the host’s own wording', () => {
    atStep('3'); mock.state.locations[0].checkinText = 'Hej {firstName}! Välkommen till {locationName}.'; render(content());
    expect(preview()).toHaveTextContent('Hej Anna! Välkommen till Harbour Inn.');
  });
});

describe('how bookings get here', () => {
  it('ends on the ready screen for a host with a plan', async () => {
    atBookings(); render(content());
    expect(screen.queryByText(/days free/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /free trial|Restart plan|Not yet/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Finish setup' }));
    await waitFor(() => expect(mock.complete).toHaveBeenCalledWith('a'));
    expect(readyFor()).toBe('a');
    expect(mock.update).not.toHaveBeenCalled();
  });
  it('starts the free trial by finishing: nothing to press for it, and no payment page', async () => {
    atBookings(); mock.state.subscriptionStatus = 'inactive'; render(content());
    expect(screen.getByText('Your free trial starts when you finish')).toBeVisible();
    expect(screen.getByText('14 days free, then $15 a month. All your properties included. No card needed.')).toBeVisible();
    const actions = screen.getByRole('group', { name: 'Finish setup' });
    expect(within(actions).getAllByRole('button').map(button => button.textContent)).toEqual(['Finish setup', 'Back']);
    fireEvent.click(screen.getByRole('button', { name: 'Finish setup' }));
    await waitFor(() => expect(mock.complete).toHaveBeenCalledWith('a'));
    expect(mock.subscribe).not.toHaveBeenCalled();
    expect(mock.leave).not.toHaveBeenCalled();
    expect(readyFor()).toBe('a');
  });
  it('asks a host whose free trial ended to start the plan, or finish without it', async () => {
    atBookings(); mock.state.subscriptionStatus = 'canceled'; mock.state.hasStripePlan = false; render(content());
    expect(screen.getByText('Your free trial has ended. Nothing goes to guests until you start your plan.')).toBeVisible();
    const actions = screen.getByRole('group', { name: 'Finish setup' });
    expect(within(actions).getAllByRole('button').map(button => button.textContent)).toEqual(['Start plan', 'Back', 'Not yet']);
    fireEvent.click(screen.getByRole('button', { name: 'Not yet' }));
    await waitFor(() => expect(mock.complete).toHaveBeenCalledWith('a'));
    expect(mock.subscribe).not.toHaveBeenCalled();
  });
  it('asks an account whose plan ended to restart it, without promising a trial', () => {
    atBookings(); mock.state.subscriptionStatus = 'canceled'; mock.state.hasStripePlan = true; render(content());
    expect(screen.getByText('Nothing goes to guests until you restart your plan.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Restart plan' })).toBeVisible();
    expect(screen.queryByText(/trial|days free/)).not.toBeInTheDocument();
  });
  it('sends a host whose payment failed to fix it, not to a free trial', async () => {
    atBookings(); mock.state.subscriptionStatus = 'past_due'; render(content());
    expect(screen.getByText('Nothing goes to guests until your payment is fixed.')).toBeVisible();
    expect(screen.queryByText(/trial|days free/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Update payment' }));
    await waitFor(() => expect(mock.leave).toHaveBeenCalledWith('https://billing.example/portal'));
    expect(mock.subscribe).not.toHaveBeenCalled();
    expect(mock.complete).not.toHaveBeenCalled();
  });
  it('says what went wrong and lets the host try again', async () => {
    atBookings(); mock.complete.mockRejectedValueOnce(new Error('Connection failed. Try again.')); render(content());
    fireEvent.click(screen.getByRole('button', { name: 'Finish setup' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Connection failed');
    expect(readyFor()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Finish setup' }));
    await waitFor(() => expect(readyFor()).toBe('a'));
  });
  it('records which channel manager the host uses, listed or not', async () => {
    atBookings(); render(content());
    expect(screen.queryByLabelText('Which one?')).not.toBeInTheDocument();
    const manager = screen.getByRole('radio', { name: 'I use a channel manager' });
    expect(manager).toHaveAccessibleDescription(/Not connected yet\. Add bookings yourself for now\.$/);
    fireEvent.click(manager);
    // Nothing in the app tells a host when a connection is ready, so it doesn't promise to.
    expect(screen.queryByText(/tell you when|coming soon/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Which one?'), { target: { value: 'other' } });
    fireEvent.change(screen.getByLabelText('Its name'), { target: { value: '  Cloudbeds ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Finish setup' }));
    await waitFor(() => expect(mock.complete).toHaveBeenCalledWith('a'));
    expect(mock.update).toHaveBeenCalledWith('a', { channelManager: 'Cloudbeds' });
  });
  it('asks where guests book, and saves it in the order listed', async () => {
    atBookings(); render(content());
    const question = screen.getByRole('group', { name: 'Where do your guests book?' });
    fireEvent.click(within(question).getByRole('checkbox', { name: /Direct/ }));
    fireEvent.click(within(question).getByRole('checkbox', { name: /Booking\.com/ }));
    expect(screen.queryByText(/no messages to Airbnb/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Finish setup' }));
    await waitFor(() => expect(mock.complete).toHaveBeenCalled());
    expect(mock.update).toHaveBeenCalledWith('a', { bookingSites: ['booking_com', 'direct'] });
  });
  it('saves the answers before the host leaves to pay', async () => {
    atBookings(); mock.state.subscriptionStatus = 'canceled'; mock.state.hasStripePlan = true; render(content());
    fireEvent.click(screen.getByRole('checkbox', { name: /Direct/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Restart plan' }));
    await waitFor(() => expect(mock.leave).toHaveBeenCalled());
    expect(mock.update).toHaveBeenCalledWith('a', { bookingSites: ['direct'] });
  });
  it('leaves no copy of what was typed behind', async () => {
    atBookings(); render(content());
    fireEvent.click(screen.getByRole('radio', { name: 'I use a channel manager' }));
    fireEvent.click(screen.getByRole('button', { name: 'Finish setup' }));
    await waitFor(() => expect(mock.complete).toHaveBeenCalled());
    await waitFor(() => expect(Object.keys(sessionStorage).filter(key => key.includes('setup-draft'))).toEqual([]));
  });
});

describe('a host whose guests all book on Airbnb', () => {
  it('is promised no messages and offered no trial for them', () => {
    atBookings(); mock.state.subscriptionStatus = 'inactive'; mock.state.locations[0].bookingSites = ['airbnb']; render(content());
    expect(preview()).toHaveTextContent('Airbnb guests get no messages');
    expect(preview()).not.toHaveTextContent('How was your stay?');
    expect(screen.queryByText(/free trial|days free|ReviewSail does the rest/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Finish setup' })).toBeVisible();
  });
  it.each(['1', '3'])('is told on step %s that Airbnb guests don’t get the message', step => {
    atStep(step); mock.state.locations[0].bookingSites = ['airbnb']; render(content());
    expect(preview()).toHaveTextContent('Guests who book on Airbnb don’t get this.');
  });
});

describe('problem alerts for a new host', () => {
  const box = () => screen.queryByRole('checkbox', { name: 'Email me if a guest reports a problem or gives 1–3 stars' });
  const set = expect.objectContaining({ p_account_id: 'acct-1' });

  it('are on, with a checked box the host can see', async () => {
    atStep('3'); render(content());
    expect(box()).toBeChecked();
    expect(box()).toHaveAccessibleDescription('Sent to owner@example.com. You can turn this off in Settings.');
    next();
    await screen.findByText('Step 4 of 4: Bookings');
    expect(mock.rpc).toHaveBeenCalledWith('set_owner_alert_preference_v1', { p_enabled: true, p_account_id: 'acct-1' });
  });
  it('stay on offer after the first two steps are saved and the page is reloaded', () => {
    mock.state.locations[0] = { ...property, name: 'Harbour Inn', recoveryEmail: 'host@example.com', googlePlaceUrl: 'https://g.page/r/example/review' };
    render(content());
    expect(screen.getByText('Step 3 of 4: During the stay')).toBeVisible();
    expect(box()).toBeChecked();
  });
  it('stay off when the host unticks the box', async () => {
    atStep('3'); render(content());
    fireEvent.click(box()!);
    next();
    await screen.findByText('Step 4 of 4: Bookings');
    expect(mock.rpc).toHaveBeenCalledWith('set_owner_alert_preference_v1', { p_enabled: false, p_account_id: 'acct-1' });
  });
  it('hold the step, and say so, when they can’t be turned on', async () => {
    mock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'Verify your sign-in email first' } });
    atStep('3'); render(content());
    next();
    expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t turn on problem alerts. Try again, or untick the box and turn them on later in Settings.');
    expect(screen.getByText('Step 3 of 4: During the stay')).toBeVisible();
  });
  it('are left as they are when an existing host sets up another property', async () => {
    // The choice is the host's, across all their properties; it was made in Settings.
    atStep('3'); mock.state.locations.push({ ...property, id: 'b', name: 'Sea View', onboardingComplete: true });
    render(content());
    expect(box()).not.toBeInTheDocument();
    next();
    await screen.findByText('Step 4 of 4: Bookings');
    expect(mock.rpc).not.toHaveBeenCalledWith('set_owner_alert_preference_v1', set);
  });

  // A check-in choice of the host's own means this step was saved, and the alerts with it.
  const comesBack = (enabled: boolean) => {
    atStep('3'); mock.state.locations[0].checkinSchedule = 'arrival';
    const save = mock.rpc.getMockImplementation()!;
    mock.rpc.mockImplementation(async (name: string, args: any) => name === 'get_owner_alert_status_v1'
      ? { data: { version: 'v1', data: { accountId: 'acct-1', email: 'owner@example.com', enabled, worker: null, attentionCount: 0, recent: [] } }, error: null }
      : save(name, args));
  };
  it('stay off for a host who turned them off and comes back', async () => {
    comesBack(false); render(content());
    await waitFor(() => expect(box()).toBeInTheDocument());
    expect(box()).not.toBeChecked();
    next();
    await screen.findByText('Step 4 of 4: Bookings');
    expect(mock.rpc).not.toHaveBeenCalledWith('set_owner_alert_preference_v1', expect.objectContaining({ p_enabled: true }));
  });
  it('show as on for a returning host who left them on', async () => {
    comesBack(true); render(content());
    await waitFor(() => expect(box()).toBeChecked());
  });
  it('are left alone when the saved choice can’t be read', async () => {
    comesBack(false); mock.rpc.mockResolvedValue({ data: null, error: { message: 'offline' } });
    render(content());
    next();
    await screen.findByText('Step 4 of 4: Bookings');
    expect(box()).not.toBeInTheDocument();
    expect(mock.rpc).not.toHaveBeenCalledWith('set_owner_alert_preference_v1', set);
  });
});

describe('Save and finish later', () => {
  it('saves the answers that are complete, and leaves the rest', async () => {
    mock.state.locations[0].timezone = 'UTC'; render(content());
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    fireEvent.change(screen.getByLabelText('Email guests can reply to'), { target: { value: 'host@home' } });
    await act(async () => { await saveSetupSoFar(); });
    expect(mock.update).toHaveBeenCalledWith('a', { name: 'Harbour Inn' });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
  it('saves a changed check-in and alerts choice, but not a suggestion the host never answered', async () => {
    atStep('3'); render(content());
    await act(async () => { await saveSetupSoFar(); });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.rpc).not.toHaveBeenCalledWith('set_owner_alert_preference_v1', expect.anything());
    fireEvent.click(screen.getByRole('radio', { name: 'No message during the stay' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Email me if a guest/ }));
    await act(async () => { await saveSetupSoFar(); });
    expect(mock.update).toHaveBeenCalledWith('a', { midstayEnabled: false });
    expect(mock.rpc).toHaveBeenCalledWith('set_owner_alert_preference_v1', { p_enabled: false, p_account_id: 'acct-1' });
  });
  it('saves a good Google link and never a broken one', async () => {
    atStep('2'); mock.state.locations[0].googlePlaceUrl = ''; render(content());
    fireEvent.change(screen.getByLabelText('Google review link'), { target: { value: 'half' } });
    await act(async () => { await saveSetupSoFar(); });
    expect(mock.update).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Google review link'), { target: { value: 'https://g.page/r/example/review' } });
    await act(async () => { await saveSetupSoFar(); });
    expect(mock.update).toHaveBeenCalledWith('a', { googlePlaceUrl: 'https://g.page/r/example/review' });
  });
  it('says so when it can’t save', async () => {
    atBookings(); mock.update.mockRejectedValue(new Error('offline')); render(content());
    fireEvent.click(screen.getByRole('checkbox', { name: /Direct/ }));
    await expect(saveSetupSoFar()).rejects.toThrow('offline');
  });
});

describe('leaving setup and coming back', () => {
  it('keeps what was typed but not saved', () => {
    const view = render(content());
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    fireEvent.change(screen.getByLabelText('Email guests can reply to'), { target: { value: 'host@example.com' } });
    view.unmount(); render(content());
    expect(screen.getByLabelText('Property name')).toHaveValue('Harbour Inn');
    expect(screen.getByLabelText('Email guests can reply to')).toHaveValue('host@example.com');
  });
  it('keeps choices made but not saved', () => {
    atStep('3'); const view = render(content());
    fireEvent.click(screen.getByRole('radio', { name: 'No message during the stay' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Email me if a guest/ }));
    view.unmount(); render(content());
    expect(screen.getByRole('radio', { name: 'No message during the stay' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Email me if a guest/ })).not.toBeChecked();
  });
  it('keeps a booking site unticked when the host cleared it', () => {
    atBookings(); mock.state.locations[0].bookingSites = ['direct'];
    const view = render(content());
    fireEvent.click(screen.getByRole('checkbox', { name: /Direct/ }));
    view.unmount(); render(content());
    expect(screen.getByRole('checkbox', { name: /Direct/ })).not.toBeChecked();
  });
  it('keeps the alerts choice when saving it failed', async () => {
    mock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'offline' } });
    atStep('3'); const view = render(content());
    next();
    await screen.findByRole('alert');
    // The check-ins were saved before the alerts call failed.
    mock.state.locations[0] = { ...mock.state.locations[0], checkinSchedule: 'arrival' };
    view.rerender(content()); view.unmount(); render(content());
    expect(screen.getByRole('checkbox', { name: /Email me if a guest/ })).toBeChecked();
  });
  it('doesn’t hide a change made somewhere else while setup was open', () => {
    const view = render(content());
    mock.state.locations = [{ ...property, name: 'Harbour Inn', recoveryEmail: 'host@example.com' }];
    view.rerender(content()); view.unmount();
    localStorage.setItem('reviewsail:setup:v1:a', '1'); render(content());
    expect(screen.getByLabelText('Property name')).toHaveValue('Harbour Inn');
    expect(screen.getByLabelText('Email guests can reply to')).toHaveValue('host@example.com');
  });
  it('drops the unsaved copy when the property was changed somewhere else', () => {
    const view = render(content());
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Old idea' } });
    view.unmount();
    mock.state.locations[0].name = 'Renamed in Settings'; localStorage.setItem('reviewsail:setup:v1:a', '1');
    render(content());
    expect(screen.getByLabelText('Property name')).toHaveValue('Renamed in Settings');
  });
  it('keeps typing on a later step after its own saves', async () => {
    mock.update.mockImplementation(async (_id: string, changes: Partial<Location>) => { mock.state.locations = [{ ...mock.state.locations[0], ...changes }]; });
    const view = render(content());
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    next();
    fireEvent.change(await screen.findByLabelText('Google review link'), { target: { value: 'https://g.page/r/half' } });
    view.unmount(); render(content());
    expect(screen.getByLabelText('Google review link')).toHaveValue('https://g.page/r/half');
  });
  it('never shows one property’s unsaved text on another', () => {
    const view = render(content());
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    view.unmount();
    mock.state = { ...mock.state, activeLocationId: 'b', locations: [{ ...property, id: 'b' }] };
    render(content());
    expect(screen.getByLabelText('Property name')).toHaveValue('');
  });
});

describe('what a refused step says', () => {
  it('points out everything missing at once, starting at the first', async () => {
    mock.state.locations[0].timezone = 'UTC'; render(content());
    fireEvent.change(screen.getByLabelText('Email guests can reply to'), { target: { value: '' } });
    next();
    expect(await screen.findAllByRole('alert')).toHaveLength(3);
    expect(screen.getByLabelText('Property name')).toHaveFocus();
    expect(screen.getByLabelText('Property name')).toHaveAccessibleDescription('Enter the property name your guests will recognise.');
    expect(screen.getByLabelText('Country')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Email guests can reply to')).toHaveAccessibleDescription(/Enter the email address guests can reach you at\./);
    // Answering one leaves the others.
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    expect(screen.getAllByRole('alert')).toHaveLength(2);
    expect(mock.update).not.toHaveBeenCalled();
  });
  it('refuses a contact email guests’ replies couldn’t reach', async () => {
    render(content());
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    const email = screen.getByLabelText('Email guests can reply to');
    fireEvent.change(email, { target: { value: 'host@home' } });
    next();
    expect(await screen.findByRole('alert')).toHaveTextContent('Check this email address. It should look like you@example.com.');
    expect(email).toHaveFocus();
    expect(mock.update).not.toHaveBeenCalled();
  });
  it('says what is wrong with a Google link once', async () => {
    atStep('2'); mock.state.locations[0].googlePlaceUrl = ''; render(content());
    fireEvent.change(screen.getByLabelText('Google review link'), { target: { value: 'hello' } });
    next();
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.getAllByText(/doesn't look like a link|valid Google review link/)).toHaveLength(1);
  });
});

describe('the Google review link', () => {
  const choose = (name: string) => fireEvent.click(screen.getByRole('radio', { name }));
  it('asks one question, then shows only the steps for that answer', () => {
    atStep('2'); mock.state.locations[0].googlePlaceUrl = ''; render(content());
    expect(screen.getByRole('group', { name: 'Do you manage this property on Google?' })).toBeVisible();
    expect(screen.queryByRole('link', { name: /Open/ })).not.toBeInTheDocument();
    choose('Yes');
    expect(screen.getByRole('link', { name: 'Open Google Business Profile' })).toHaveAttribute('href', 'https://business.google.com/reviews');
    expect(screen.queryByRole('link', { name: 'Open Google’s place finder' })).not.toBeInTheDocument();
    choose('No, or not sure');
    expect(screen.getByRole('link', { name: 'Open Google’s place finder' })).toHaveAttribute('href', expect.stringContaining('places-placeid-finder'));
    expect(screen.queryByRole('link', { name: 'Open Google Business Profile' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Google review link')).toHaveAttribute('placeholder', 'ChIJ…');
  });
  it('puts the question away once the link is right', () => {
    atStep('2'); mock.state.locations[0].googlePlaceUrl = ''; render(content());
    fireEvent.change(screen.getByLabelText('Google review link'), { target: { value: 'ChIJN1t_tDeuEmsRUsoyG83frY4' } });
    expect(screen.queryByRole('group', { name: 'Do you manage this property on Google?' })).not.toBeInTheDocument();
    expect(screen.getByText('Link added. The button is now on the guest’s page.')).toBeVisible();
  });
  it('is removed when the host clears a saved one', async () => {
    atStep('2'); render(content());
    fireEvent.change(screen.getByLabelText('Google review link'), { target: { value: '' } });
    next();
    await screen.findByRole('heading', { name: 'Check in while guests are still there?' });
    expect(mock.update).toHaveBeenCalledWith('a', { googlePlaceUrl: '' });
  });
});

