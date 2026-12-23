import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { OnboardingWizard } from './OnboardingWizard';
import type { Location } from '../../context/ReviewSailContext';
const mock = vi.hoisted(() => ({ state: {} as any, role: 'admin', update: vi.fn(), complete: vi.fn(), sendTest: vi.fn(), subscribe: vi.fn(), portal: vi.fn(), leave: vi.fn(), rpc: vi.fn() }));
vi.mock('../../integrations/supabase/client', () => ({ supabase: { rpc: mock.rpc } }));
vi.mock('../../context/ReviewSailContext', () => ({ useReviewSail: () => ({ ...mock.state, updateLocationSettings: mock.update, completeOnboarding: mock.complete, sendTestReviewRequest: mock.sendTest, subscribe: mock.subscribe, openBillingPortal: mock.portal }) }));
vi.mock('../../lib/redirect', () => ({ leaveForCheckout: mock.leave }));
vi.mock('../../lib/timezones', async importOriginal => ({ ...await importOriginal<typeof import('../../lib/timezones')>(), browserTimezone: () => 'Europe/Stockholm' }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ role: mock.role, accountId: 'acct-1', session: { user: { email: 'owner@example.com' } } }) }));
const property: Location = { id: 'a', name: 'Main Location', timezone: 'America/Los_Angeles', googlePlaceUrl: '', onboardingComplete: false, preferredSendHour: 10, enableEmail: true, enableSms: false, midstayEnabled: false, midstayDay: 2, recoveryEmail: '' };
function Path() { return <output>{useLocation().pathname}</output>; }
const content = (path = '/dashboard') => <MemoryRouter initialEntries={[path]}><OnboardingWizard /><Path /></MemoryRouter>;
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); mock.role = 'admin'; mock.state = { activeLocationId: 'a', locations: [{ ...property }], subscriptionStatus: 'active' }; mock.subscribe.mockReset().mockResolvedValue({ success: true, url: 'https://checkout.example/session' }); mock.portal.mockReset().mockResolvedValue({ success: true, url: 'https://billing.example/portal' }); mock.leave.mockReset(); mock.update.mockReset().mockResolvedValue(undefined); mock.complete.mockReset().mockResolvedValue(undefined); mock.sendTest.mockReset().mockResolvedValue({ success: true }); mock.rpc.mockReset().mockImplementation(async (_name: string, args: { p_enabled: boolean; p_account_id: string }) => ({ data: { enabled: args.p_enabled, accountId: args.p_account_id }, error: null })); });
const atStep = (step: string) => { mock.state.locations[0] = { ...property, name: 'Harbour Inn', googlePlaceUrl: 'https://g.page/r/example/review' }; localStorage.setItem('reviewsail:setup:v1:a', step); };
const atTryIt = () => atStep('4');
const atBookings = () => atStep('5');

describe('property setup', () => {
  it('saves the persisted timezone and resumes after a reload', async () => {
    const view = render(content());
    expect(screen.getByLabelText('Country')).toHaveValue('US');
    expect(screen.getByLabelText('Time zone')).toHaveValue('America/Los_Angeles');
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    fireEvent.change(screen.getByLabelText('Your contact email'), {target:{value:'host@example.com'}});
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    await screen.findByRole('heading', { name: 'Your guest links' });
    expect(mock.update).toHaveBeenCalledWith('a', { name: 'Harbour Inn', timezone: 'America/Los_Angeles', recoveryEmail:'host@example.com', bookingSites: null });
    view.unmount(); mock.state.locations[0].name = 'Harbour Inn'; render(content());
    expect(screen.getByLabelText('Google review link (optional)')).toBeVisible();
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
    mock.state.locations[0].name = 'Harbour Inn'; render(content());
    fireEvent.change(screen.getByLabelText('Google review link (optional)'), { target: { value: 'not a link' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That doesn\'t look like a link. Paste the full URL, starting with https://');
    expect(mock.update).not.toHaveBeenCalled();
  });
  it('refuses another site’s link, and says what to paste', async () => {
    mock.state.locations[0].name = 'Harbour Inn'; render(content());
    fireEvent.change(screen.getByLabelText('Google review link (optional)'), { target: { value: 'https://evil.example/google.com/maps' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That isn\'t a Google link. Paste your Google review link or Place ID.');
    expect(mock.update).not.toHaveBeenCalled();
  });
  it('refuses a property name with a web address in it, beside the name', async () => {
    render(content());
    const name = screen.getByLabelText('Property name');
    fireEvent.change(name, { target: { value: 'Win at evil.example' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('web address');
    expect(name).toHaveFocus();
    expect(mock.update).not.toHaveBeenCalled();
  });
  it('shows final-step errors and lets the user retry', async () => {
    atBookings();
    mock.complete.mockRejectedValueOnce(new Error('Connection failed. Try again.'));
    render(content()); fireEvent.click(screen.getByRole('button', { name: 'Add my first booking' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Connection failed');
    fireEvent.click(screen.getByRole('button', { name: 'Add my first booking' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('/import'));
  });
  it('navigates after the completed form disappears during cache refresh', async () => {
    atBookings();
    let resolve!: () => void; mock.complete.mockImplementation(() => new Promise<void>(done => { resolve = done; }));
    const view = render(content()); fireEvent.click(screen.getByRole('button', { name: 'Add my first booking' }));
    mock.state.locations[0].onboardingComplete = true; view.rerender(content());
    await act(async () => { resolve(); });
    expect(screen.getByRole('status')).toHaveTextContent('/import');
  });
  it('does not navigate to import for a different property after a pending completion', async () => {
    atBookings();
    let resolve!: () => void; mock.complete.mockImplementation(() => new Promise<void>(done => { resolve = done; }));
    const view = render(content()); fireEvent.click(screen.getByRole('button', { name: 'Add my first booking' }));
    mock.state = { activeLocationId: 'b', locations: [{ ...property, id: 'b' }] }; view.rerender(content());
    await act(async () => { resolve(); });
    expect(screen.getByRole('status')).toHaveTextContent('/dashboard');
    expect(screen.getByLabelText('Property name')).toHaveValue('');
  });
  it('does not offer staff a form they cannot save', () => {
    mock.role = 'staff'; render(content());
    expect(screen.queryByLabelText('Property name')).not.toBeInTheDocument();
    expect(screen.getByText(/administrator needs to finish/)).toBeVisible();
  });
  it('keeps the check-in step to check-ins, then saves them and moves on', async () => {
    mock.state.locations[0] = { ...property, name: 'Harbour Inn', googlePlaceUrl: 'https://g.page/r/example/review' };
    render(content());
    // What happens after checkout is shown once, on the last step.
    expect(screen.queryByText(/After checkout, each guest gets/)).not.toBeInTheDocument();
    expect(screen.queryByText(/queued invites/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByRole('heading', { name: 'See what your guests get' })).toBeVisible();
    expect(mock.complete).not.toHaveBeenCalled();
  });
  it('emails the owner a test, then moves on to bookings', async () => {
    atTryIt(); render(content());
    expect(screen.getByText(/owner@example\.com/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Email me a test' }));
    expect(await screen.findByText(/Sent\. Check your inbox/)).toBeVisible();
    expect(mock.sendTest).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Email me a test' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('heading', { name: 'How will you add bookings?' })).toBeVisible();
    expect(mock.complete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Add my first booking' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('/import'));
    expect(mock.complete).toHaveBeenCalledWith('a');
  });
  it('says why a test could not go and still lets the owner finish', async () => {
    atTryIt(); mock.sendTest.mockResolvedValue({ success: false, error: 'You’ve sent 3 test emails today. You can send another tomorrow.' });
    render(content());
    fireEvent.click(screen.getByRole('button', { name: 'Email me a test' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('3 test emails today');
    fireEvent.click(screen.getByRole('button', { name: 'Skip for now' }));
    expect(await screen.findByRole('heading', { name: 'How will you add bookings?' })).toBeVisible();
  });
  it('asks one question and shows what each guest gets, without the long notes', () => {
    atBookings(); mock.state.locations[0].googlePlaceUrl = ''; render(content());
    expect(screen.getByRole('heading', { name: 'How will you add bookings?' })).toBeVisible();
    expect(screen.getByText('Add each booking before the guest arrives. ReviewSail does the rest.')).toBeVisible();
    const gets = screen.getByRole('region', { name: 'What each guest gets' });
    expect(gets).toHaveTextContent('After checkout“How was your stay?”');
    expect(gets).toHaveTextContent('3 days laterOne reminder, if they haven’t replied');
    expect(gets).toHaveTextContent('When they writeYou see it in Guest feedback');
    expect(gets).toHaveTextContent('If it’s a problemYou get an email too');
    // Check-ins are off for this property, so they aren't promised.
    expect(gets).not.toHaveTextContent('During the stay');
    expect(gets).toHaveTextContent('Airbnb stays are kept for your records, not messaged.');
    for (const gone of [/Your part/, /extranet/, /Added after arrival/, /every Monday/, /forwarding email/, /Ready-made messages/]) {
      expect(screen.queryByText(gone)).not.toBeInTheDocument();
    }
  });
  it('promises the check-in and the Google reminder when the property has them', () => {
    atBookings();
    mock.state.locations[0] = { ...mock.state.locations[0], midstayEnabled: true, googlePlaceUrl: 'https://g.page/r/example/review' };
    render(content());
    const gets = screen.getByRole('region', { name: 'What each guest gets' });
    expect(gets).toHaveTextContent('During the stayA check-in');
    expect(gets).toHaveTextContent('Next morningOne Google review reminder');
  });
  it('promises the check-ins the chosen schedule sends', () => {
    atBookings();
    mock.state.locations[0] = { ...mock.state.locations[0], midstayEnabled: true, checkinSchedule: 'both', usualArrival: '16:00', timezone: 'Europe/Stockholm' };
    render(content());
    expect(screen.getByRole('region', { name: 'What each guest gets' })).toHaveTextContent('During the stayTwo check-ins: arrival day and the next day');
  });
  it('promises one morning check-in when a late arrival moves it', () => {
    atBookings();
    mock.state.locations[0] = { ...mock.state.locations[0], midstayEnabled: true, checkinSchedule: 'both', usualArrival: '19:00', timezone: 'Europe/Stockholm' };
    render(content());
    expect(screen.getByRole('region', { name: 'What each guest gets' })).toHaveTextContent('During the stayOne check-in, the morning after arrival');
  });
  it('says in one line that nothing goes out before a plan, and keeps Back apart', () => {
    atBookings(); mock.state.subscriptionStatus = 'inactive'; render(content());
    expect(screen.getByText('Nothing goes to guests until your free trial starts. No card needed. You can add bookings first.')).toBeVisible();
    const actions = screen.getByRole('group', { name: 'Finish setup' });
    expect(within(actions).getAllByRole('button').map(button => button.textContent)).toEqual(['Start your free trial', 'Add my first booking', 'I’ll do it later']);
    expect(screen.getByRole('button', { name: 'Back' })).toBeVisible();
  });
  it('mentions the guest details link for hosts who add bookings themselves', () => {
    atBookings(); render(content());
    expect(screen.getByText('Upload your reservations list, type one in, or send guests your link.')).toBeVisible();
  });
  it('records which channel manager the host uses', async () => {
    atBookings(); render(content());
    expect(screen.queryByLabelText('Which one?')).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('I use a channel manager'));
    fireEvent.change(screen.getByLabelText('Which one?'), { target: { value: 'Smoobu' } });
    expect(screen.getByText(/Connecting it is coming soon/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Add my first booking' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('/import'));
    expect(mock.update).toHaveBeenCalledWith('a', { channelManager: 'Smoobu' });
    expect(mock.complete).toHaveBeenCalledWith('a');
  });
  it('lets the host name a channel manager that is not listed', async () => {
    atBookings(); render(content());
    fireEvent.click(screen.getByLabelText('I use a channel manager'));
    fireEvent.change(screen.getByLabelText('Which one?'), { target: { value: 'other' } });
    fireEvent.change(screen.getByLabelText('Its name'), { target: { value: '  Cloudbeds ' } });
    fireEvent.click(screen.getByRole('button', { name: 'I’ll do it later' }));
    await waitFor(() => expect(mock.complete).toHaveBeenCalledWith('a'));
    expect(mock.update).toHaveBeenCalledWith('a', { channelManager: 'Cloudbeds' });
    expect(screen.getByRole('status')).toHaveTextContent('/dashboard');
  });
  it('saves nothing extra for a host who adds bookings themself', async () => {
    atBookings(); render(content());
    fireEvent.click(screen.getByRole('button', { name: 'I’ll do it later' }));
    await waitFor(() => expect(mock.complete).toHaveBeenCalledWith('a'));
    expect(mock.update).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('/dashboard');
  });
  it('asks where a new property is instead of taking the host’s own time zone', async () => {
    // The host's device says Stockholm (mocked above); the property could be anywhere.
    mock.state.locations[0].timezone = 'UTC'; render(content());
    expect(screen.getByLabelText('Country')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByText('Choose the country the property is in.')).toBeVisible();
    expect(mock.update).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Country'), { target: { value: 'US' } });
    fireEvent.change(screen.getByLabelText('Time zone'), { target: { value: 'America/New_York' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    await waitFor(() => expect(mock.update).toHaveBeenCalledWith('a', expect.objectContaining({ timezone: 'America/New_York' })));
  });
  it('waits for the time zone in a country that has several', async () => {
    render(content());
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    fireEvent.change(screen.getByLabelText('Country'), { target: { value: 'ES' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Choose the time zone the property is in.'));
    expect(mock.update).not.toHaveBeenCalled();
  });
  it('asks only what step 1 needs: no arrival time, and the contact email filled in', async () => {
    render(content());
    expect(screen.queryByLabelText(/Usual arrival time/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Your contact email')).toHaveValue('owner@example.com');
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    await waitFor(() => expect(mock.update).toHaveBeenCalledWith('a', { name: 'Harbour Inn', timezone: 'America/Los_Angeles', recoveryEmail: 'owner@example.com', bookingSites: null }));
  });
  it('says who sees the contact email and where replies go', () => {
    render(content());
    expect(screen.getByLabelText('Your contact email')).toHaveAccessibleDescription(
      'Guests see this address when they need to reach you, and replies to your messages come here.');
  });
  it('puts the cursor on a missing name, says why beside it, and clears it once typed', async () => {
    render(content());
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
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
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    const country = screen.getByLabelText('Country');
    await waitFor(() => expect(country).toHaveFocus());
    expect(country).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Property name')).not.toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(country, { target: { value: 'SE' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
  it('asks for the country without a warning colour before the host has done anything', () => {
    mock.state.locations[0].timezone = 'UTC'; render(content());
    expect(screen.getByText('Choose the country, so messages go out on the property’s local time.')).not.toHaveClass('text-caution');
  });
  it('names the second step for both links on it', () => {
    atStep('2'); render(content());
    expect(screen.getByText('Step 2 of 5 · Guest links')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Your guest links' })).toBeVisible();
  });
  it('says the test can take a few seconds while it sends', async () => {
    atTryIt();
    let finish!: (outcome: { success: boolean }) => void;
    mock.sendTest.mockImplementation(() => new Promise(done => { finish = done; }));
    render(content());
    fireEvent.click(screen.getByRole('button', { name: 'Email me a test' }));
    expect(await screen.findByText('Sending now. It can take up to 10 seconds.')).toBeVisible();
    await act(async () => finish({ success: true }));
    expect(screen.queryByText('Sending now. It can take up to 10 seconds.')).not.toBeInTheDocument();
  });
  it('keeps a contact email the host saved before', () => {
    mock.state.locations[0].recoveryEmail = 'host@example.com'; render(content());
    expect(screen.getByLabelText('Your contact email')).toHaveValue('host@example.com');
  });
  it('tells a host without a plan that nothing goes out yet, and starts the plan from the last step', async () => {
    atBookings(); mock.state.subscriptionStatus = 'inactive'; render(content());
    expect(screen.getByText(/Nothing goes to guests until your free trial starts/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Start your free trial' }));
    await waitFor(() => expect(mock.leave).toHaveBeenCalledWith('https://checkout.example/session'));
  });
  it('leaves setup open while the host is paying, and finishes it once they have', async () => {
    atBookings(); mock.state.subscriptionStatus = 'inactive';
    const leaving = render(content());
    fireEvent.click(screen.getByRole('button', { name: 'Start your free trial' }));
    await waitFor(() => expect(mock.leave).toHaveBeenCalled());
    expect(mock.complete).not.toHaveBeenCalled();
    leaving.unmount();
    // Backed out of Stripe: the last step is still there.
    const backedOut = render(content());
    expect(screen.getByRole('button', { name: 'Start your free trial' })).toBeVisible();
    expect(mock.complete).not.toHaveBeenCalled();
    backedOut.unmount();
    // Stripe sends a host here only after checkout; the plan itself can show up a little later.
    render(content('/dashboard?checkout_success=true'));
    await waitFor(() => expect(mock.complete).toHaveBeenCalledWith('a'));
    expect(mock.complete).toHaveBeenCalledTimes(1);
  });
  it('keeps the channel manager chosen before paying', async () => {
    atBookings(); mock.state.subscriptionStatus = 'inactive';
    const leaving = render(content());
    fireEvent.click(screen.getByRole('radio', { name: /channel manager/i }));
    fireEvent.change(screen.getByLabelText('Which one?'), { target: { value: 'Lodgify' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start your free trial' }));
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
  it('sends a host whose payment failed to fix it, not to a free trial', async () => {
    atBookings(); mock.state.subscriptionStatus = 'past_due'; render(content());
    expect(screen.getByText('Nothing goes to guests until your payment is fixed. You can add bookings first.')).toBeVisible();
    expect(screen.queryByText(/free trial/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Update payment' }));
    await waitFor(() => expect(mock.leave).toHaveBeenCalledWith('https://billing.example/portal'));
    expect(mock.subscribe).not.toHaveBeenCalled();
    expect(mock.complete).not.toHaveBeenCalled();
  });
  it('keeps the host on the last step when checkout cannot start', async () => {
    atBookings(); mock.state.subscriptionStatus = 'inactive';
    mock.subscribe.mockResolvedValue({ success: false, error: 'Checkout is unavailable right now.' });
    render(content()); fireEvent.click(screen.getByRole('button', { name: 'Start your free trial' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Checkout is unavailable right now.');
    expect(mock.complete).not.toHaveBeenCalled();
    expect(mock.leave).not.toHaveBeenCalled();
  });
  it('says nothing about a plan to a host who already has one', () => {
    atBookings(); render(content());
    expect(screen.queryByText(/Nothing goes to guests until/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /free trial|Restart plan/ })).not.toBeInTheDocument();
  });
  it('asks an account whose plan ended to restart it, without promising a trial', () => {
    atBookings(); mock.state.subscriptionStatus = 'canceled'; render(content());
    expect(screen.getByText('Nothing goes to guests until you restart your plan. You can add bookings first.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Restart plan' })).toBeVisible();
    expect(screen.queryByText(/free trial/)).not.toBeInTheDocument();
  });
  it('says which of the five steps the host is on', async () => {
    render(content());
    expect(screen.getByText('Step 1 of 5 · Property')).toBeVisible();
    expect(screen.getByRole('progressbar', { name: 'Setup progress' })).toHaveAttribute('aria-valuenow', '1');
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByText('Step 2 of 5 · Guest links')).toBeVisible();
    expect(screen.getByRole('progressbar', { name: 'Setup progress' })).toHaveAttribute('aria-valuenow', '2');
  });
  it('keeps step 1 short: the check-in wording is shown once, with the check-ins', () => {
    render(content());
    expect(screen.queryByText('Example guest message')).not.toBeInTheDocument();
  });
  it('shows the real check-in wording, or the host’s own, on the check-in step', () => {
    atStep('3');
    mock.state.locations[0] = { ...mock.state.locations[0], midstayEnabled: true, checkinSchedule: 'arrival' };
    const view = render(content());
    expect(screen.getAllByText('“Hi Anna! How are you settling in? Need anything? Ask your host.”').length).toBeGreaterThan(0);
    view.unmount();
    mock.state.locations[0] = { ...mock.state.locations[0], checkinText: 'Hej {firstName}! Välkommen till {locationName}.' };
    render(content());
    expect(screen.getAllByText('“Hej Anna! Välkommen till Harbour Inn.”').length).toBeGreaterThan(0);
  });
  it('leads step 2 with the Google review link, then the help code', () => {
    atStep('2'); render(content());
    const google = screen.getByLabelText('Google review link (optional)');
    const help = screen.getByRole('heading', { name: 'Guest help link' });
    expect(google.compareDocumentPosition(help) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('where guests book', () => {
  it('is asked on the first step, and saved with it', async () => {
    render(content());
    const question = screen.getByRole('group', { name: 'Where do your guests book?' });
    for (const site of ['Booking.com', 'Airbnb', 'Direct', 'Other sites']) {
      expect(within(question).getByRole('checkbox', { name: new RegExp(site) })).not.toBeChecked();
    }
    fireEvent.click(within(question).getByRole('checkbox', { name: /Direct/ }));
    fireEvent.click(within(question).getByRole('checkbox', { name: /Booking\.com/ }));
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    // Saved in the order the question lists them, not the order ticked.
    await waitFor(() => expect(mock.update).toHaveBeenCalledWith('a', expect.objectContaining({ bookingSites: ['booking_com', 'direct'] })));
  });
  it('says nothing about Airbnb to a host whose guests don’t book there', () => {
    atBookings(); mock.state.locations[0].bookingSites = ['booking_com', 'direct']; render(content());
    expect(screen.getByRole('region', { name: 'What each guest gets' })).toBeVisible();
    expect(screen.queryByText(/Airbnb/)).not.toBeInTheDocument();
  });
  it('keeps the help poster’s Airbnb line for a host who takes Airbnb guests', () => {
    atStep('2'); mock.state.locations[0].bookingSites = ['airbnb']; mock.state.locations[0].publicHelpSlug = 'harbour-inn'; render(content());
    expect(screen.getByText(/Don’t share this link in Airbnb messages\./)).toBeInTheDocument();
  });
});

describe('problem alerts for a new host', () => {
  const box = () => screen.queryByRole('checkbox', { name: 'Email me when a guest reports a problem or leaves 1–3 stars' });
  const saveFirstStep = () => {
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
  };

  it('are on, with a checked box the host can see', async () => {
    render(content());
    expect(box()).toBeChecked();
    expect(screen.getByText('Sent to owner@example.com, your sign-in email. You can turn this off in Settings, under Emails to you.')).toBeVisible();
    saveFirstStep();
    await screen.findByRole('heading', { name: 'Your guest links' });
    expect(mock.rpc).toHaveBeenCalledWith('set_owner_alert_preference_v1', { p_enabled: true, p_account_id: 'acct-1' });
  });

  it('stay off when the host unticks the box', async () => {
    render(content());
    fireEvent.click(box()!);
    saveFirstStep();
    await screen.findByRole('heading', { name: 'Your guest links' });
    expect(mock.rpc).toHaveBeenCalledWith('set_owner_alert_preference_v1', { p_enabled: false, p_account_id: 'acct-1' });
  });

  it('hold the step, and say so, when they can’t be turned on', async () => {
    mock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'Verify your sign-in email first' } });
    render(content());
    saveFirstStep();
    expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t turn on problem alerts. Try again, or untick the box and turn them on later in Settings.');
    expect(screen.getByRole('heading', { name: 'Make it feel like you' })).toBeVisible();
  });

  it('are left as they are when an existing host sets up another property', async () => {
    // The choice is the host's, across all their properties; it was made in Settings.
    mock.state.locations = [{ ...property }, { ...property, id: 'b', name: 'Sea View', onboardingComplete: true }];
    render(content());
    expect(box()).not.toBeInTheDocument();
    saveFirstStep();
    await screen.findByRole('heading', { name: 'Your guest links' });
    expect(mock.rpc).not.toHaveBeenCalledWith('set_owner_alert_preference_v1', expect.anything());
  });

  // A saved contact email means step 1 was saved, and the choice with it.
  const comesBack = (enabled: boolean) => {
    mock.state.locations[0] = { ...property, name: 'Harbour Inn', recoveryEmail: 'host@example.com' };
    localStorage.setItem('reviewsail:setup:v1:a', '1');
    const save = mock.rpc.getMockImplementation()!;
    mock.rpc.mockImplementation(async (name: string, args: any) => name === 'get_owner_alert_status_v1'
      ? { data: { version: 'v1', data: { accountId: 'acct-1', email: 'owner@example.com', enabled, worker: null, attentionCount: 0, recent: [] } }, error: null }
      : save(name, args));
  };

  it('stay off for a host who turned them off and comes back to step 1', async () => {
    comesBack(false); render(content());
    await waitFor(() => expect(box()).toBeInTheDocument());
    expect(box()).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    await screen.findByRole('heading', { name: 'Your guest links' });
    expect(mock.rpc).not.toHaveBeenCalledWith('set_owner_alert_preference_v1', expect.objectContaining({ p_enabled: true }));
  });

  it('show as on for a returning host who left them on', async () => {
    comesBack(true); render(content());
    await waitFor(() => expect(box()).toBeChecked());
  });

  it('are left alone when the saved choice can’t be read', async () => {
    comesBack(false); mock.rpc.mockResolvedValue({ data: null, error: { message: 'offline' } });
    render(content());
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    await screen.findByRole('heading', { name: 'Your guest links' });
    expect(box()).not.toBeInTheDocument();
    expect(mock.rpc).not.toHaveBeenCalledWith('set_owner_alert_preference_v1', expect.anything());
  });

  it('aren’t promised on the last step when the host turned them off', async () => {
    comesBack(false); localStorage.setItem('reviewsail:setup:v1:a', '5'); render(content());
    await waitFor(() => expect(mock.rpc).toHaveBeenCalledWith('get_owner_alert_status_v1', expect.anything()));
    const gets = screen.getByRole('region', { name: 'What each guest gets' });
    expect(gets).toHaveTextContent('When they writeYou see it in Guest feedback');
    expect(gets).not.toHaveTextContent('You get an email');
  });
});

describe('leaving setup and coming back', () => {
  it('keeps what was typed but not saved', () => {
    const view = render(content());
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    fireEvent.change(screen.getByLabelText('Your contact email'), { target: { value: 'host@example.com' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /Direct/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Email me when a guest/ }));
    view.unmount(); render(content());
    expect(screen.getByLabelText('Property name')).toHaveValue('Harbour Inn');
    expect(screen.getByLabelText('Your contact email')).toHaveValue('host@example.com');
    expect(screen.getByRole('checkbox', { name: /Direct/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Email me when a guest/ })).not.toBeChecked();
  });
  it('keeps a booking site unticked when the host cleared it', () => {
    mock.state.locations[0].bookingSites = ['direct'];
    const view = render(content());
    fireEvent.click(screen.getByRole('checkbox', { name: /Direct/ }));
    view.unmount(); render(content());
    expect(screen.getByRole('checkbox', { name: /Direct/ })).not.toBeChecked();
  });
  it('keeps the alerts choice when saving it failed', async () => {
    mock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'offline' } });
    const view = render(content());
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    await screen.findByRole('alert');
    // The property itself was saved before the alerts call failed.
    Object.assign(mock.state.locations[0], { name: 'Harbour Inn', recoveryEmail: 'owner@example.com' });
    view.rerender(content()); view.unmount(); localStorage.setItem('reviewsail:setup:v1:a', '1'); render(content());
    expect(screen.getByRole('checkbox', { name: /Email me when a guest/ })).toBeChecked();
  });
  it('drops the unsaved copy when the property was changed somewhere else', () => {
    const view = render(content());
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Old idea' } });
    view.unmount();
    mock.state.locations[0].name = 'Renamed in Settings'; localStorage.setItem('reviewsail:setup:v1:a', '1');
    render(content());
    expect(screen.getByLabelText('Property name')).toHaveValue('Renamed in Settings');
  });
  it('doesn’t hide a change made somewhere else while setup was open', () => {
    const view = render(content());
    mock.state.locations = [{ ...property, name: 'Harbour Inn', recoveryEmail: 'host@example.com', bookingSites: ['airbnb'] }];
    view.rerender(content()); view.unmount();
    localStorage.setItem('reviewsail:setup:v1:a', '1'); render(content());
    expect(screen.getByRole('checkbox', { name: /Airbnb/ })).toBeChecked();
    expect(screen.getByLabelText('Your contact email')).toHaveValue('host@example.com');
  });
  it('keeps typing on a later step after its own saves', async () => {
    mock.update.mockImplementation(async (_id: string, changes: Partial<Location>) => { mock.state.locations = [{ ...mock.state.locations[0], ...changes }]; });
    const view = render(content());
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    fireEvent.change(await screen.findByLabelText('Google review link (optional)'), { target: { value: 'https://g.page/r/half' } });
    view.unmount(); render(content());
    expect(screen.getByLabelText('Google review link (optional)')).toHaveValue('https://g.page/r/half');
  });
  it('never shows one property’s unsaved text on another', () => {
    const view = render(content());
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    view.unmount();
    mock.state = { ...mock.state, activeLocationId: 'b', locations: [{ ...property, id: 'b' }] };
    render(content());
    expect(screen.getByLabelText('Property name')).toHaveValue('');
  });
  it('leaves no copy behind once setup is finished', async () => {
    atBookings(); render(content());
    fireEvent.click(screen.getByLabelText('I use a channel manager'));
    fireEvent.click(screen.getByRole('button', { name: 'I’ll do it later' }));
    await waitFor(() => expect(mock.complete).toHaveBeenCalled());
    await waitFor(() => expect(sessionStorage).toHaveLength(0));
  });
});

describe('what a refused step says', () => {
  const next = () => fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));

  it('points out everything missing at once, starting at the first', async () => {
    mock.state.locations[0].timezone = 'UTC'; render(content());
    fireEvent.change(screen.getByLabelText('Your contact email'), { target: { value: '' } });
    next();
    expect(await screen.findAllByRole('alert')).toHaveLength(3);
    expect(screen.getByLabelText('Property name')).toHaveFocus();
    expect(screen.getByLabelText('Property name')).toHaveAccessibleDescription('Enter the property name your guests will recognise.');
    expect(screen.getByLabelText('Country')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Your contact email')).toHaveAccessibleDescription(/Enter the email address guests can reach you at\./);
    // Answering one leaves the others.
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    expect(screen.getAllByRole('alert')).toHaveLength(2);
    expect(mock.update).not.toHaveBeenCalled();
  });
  it('refuses a contact email guests’ replies couldn’t reach', async () => {
    render(content());
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Harbour Inn' } });
    const email = screen.getByLabelText('Your contact email');
    fireEvent.change(email, { target: { value: 'host@home' } });
    next();
    expect(await screen.findByRole('alert')).toHaveTextContent('Check this email address. It should look like you@example.com.');
    expect(email).toHaveFocus();
    expect(mock.update).not.toHaveBeenCalled();
  });
  it('says what is wrong with a Google link once', async () => {
    mock.state.locations[0].name = 'Harbour Inn'; render(content());
    fireEvent.change(screen.getByLabelText('Google review link (optional)'), { target: { value: 'hello' } });
    next();
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.getAllByText(/doesn't look like a link|valid Google review link/)).toHaveLength(1);
  });
});

describe('the Google review link', () => {
  it('is removed when the host clears a saved one', async () => {
    atStep('2'); render(content());
    fireEvent.change(screen.getByLabelText('Google review link (optional)'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    await screen.findByRole('heading', { name: 'Check in with guests during their stay' });
    expect(mock.update).toHaveBeenCalledWith('a', { googlePlaceUrl: '' });
  });
});

describe('a host whose guests all book on Airbnb', () => {
  it('is promised no messages and offered no trial for them', () => {
    atBookings(); mock.state.subscriptionStatus = 'inactive'; mock.state.locations[0].bookingSites = ['airbnb'];
    render(content());
    expect(screen.queryByRole('region', { name: 'What each guest gets' })).not.toBeInTheDocument();
    expect(screen.queryByText('“How was your stay?”')).not.toBeInTheDocument();
    expect(screen.getByText('ReviewSail sends no messages to Airbnb guests, so none of yours get one. The help code you print for the property still works for them.')).toBeVisible();
    expect(screen.queryByText(/free trial/)).not.toBeInTheDocument();
    expect(screen.queryByText(/ReviewSail does the rest/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add my first booking' })).toBeVisible();
  });
  it.each(['3', '4'])('is told on step %s that Airbnb guests don’t get it', step => {
    atStep(step); mock.state.locations[0].bookingSites = ['airbnb']; render(content());
    expect(screen.getByText(/^Airbnb guests don’t get th/)).toBeVisible();
  });
});
