import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import ReviewReply from './ReviewReply';

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), active: 'loc-a', status: 'trialing', loading: false, sites: null as string[] | null, google: '', page: '' }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { functions: { invoke: mocks.invoke } } }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => ({
  activeLocationId: mocks.active, subscriptionStatus: mocks.status, loading: mocks.loading, locations: [{ id: 'loc-a', name: 'Gransäng Loft House', bookingSites: mocks.sites, googlePlaceUrl: mocks.google, bookingPageUrl: mocks.page }, { id: 'loc-b', name: 'Harbour Inn' }],
}) }));

// supabase-js reports a non-2xx answer as an error whose body sits in context.
const httpError = (body: unknown) => ({ message: 'Edge Function returned a non-2xx status code',
  context: new Response(JSON.stringify(body), { status: 503 }) });
const answer = (draft: string) => ({ data: { draft }, error: null });
const REVIEW = 'Underbart loft, bastun var fantastisk.';
const clipboard = { writeText: vi.fn(), readText: vi.fn() };
let view: ReturnType<typeof render>;
const ui = () => <MemoryRouter><ReviewReply /></MemoryRouter>;

beforeEach(() => {
  Object.assign(mocks, { active: 'loc-a', status: 'trialing', loading: false, sites: null, google: '', page: '' });
  mocks.invoke.mockReset().mockResolvedValue(answer('Tack för att du bodde hos oss!'));
  clipboard.writeText.mockReset().mockResolvedValue(undefined);
  clipboard.readText.mockReset().mockResolvedValue(REVIEW);
  Object.assign(navigator, { clipboard });
  view = render(ui());
});

const box = () => screen.getByLabelText('The guest’s review') as HTMLTextAreaElement;
const type = (text = REVIEW) => fireEvent.change(box(), { target: { value: text } });
/** What a browser does: the paste event first, then the text lands in the field. */
const paste = (text = REVIEW) => { fireEvent.paste(box(), { clipboardData: { getData: () => text } }); type(text); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const sent = (call = 0) => mocks.invoke.mock.calls[call][1].body;
const reply = () => screen.findByLabelText('Your reply');

it('asks for nothing but the review', () => {
  expect(screen.getByRole('heading', { level: 1, name: 'Review replies' })).toBeInTheDocument();
  expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
  expect(screen.getByText(/you decide what gets posted/)).toBeInTheDocument();
});

it('keeps a place for the reply under the review, in the property’s name', async () => {
  const place = screen.getByRole('region', { name: 'The reply' });
  expect(within(place).getByText('Gransäng Loft House')).toBeInTheDocument();
  expect(within(place).getByText(/Your reply appears here, in the guest’s language/)).toBeInTheDocument();
  expect(screen.queryByText('Example')).not.toBeInTheDocument();
  paste();
  await reply();
  expect(screen.queryByText(/Your reply appears here/)).not.toBeInTheDocument();
});

it('writes the reply as soon as a review is pasted, once', async () => {
  paste();
  expect(await reply()).toHaveValue('Tack för att du bodde hos oss!');
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
  expect(mocks.invoke).toHaveBeenCalledWith('generate-review-reply', { body: { locationId: 'loc-a', reviewText: REVIEW, tone: 'warm' } });
});

it('pastes and writes with one button', async () => {
  press('Paste the review');
  expect(await reply()).toHaveValue('Tack för att du bodde hos oss!');
  expect(box()).toHaveValue(REVIEW);
  expect(sent().reviewText).toBe(REVIEW);
});

it('says how to go on when the browser won’t hand over what was copied', async () => {
  clipboard.readText.mockRejectedValue(new Error('denied'));
  press('Paste the review');
  expect(await screen.findByRole('alert')).toHaveTextContent('Your browser didn’t allow that. Paste the review into the box instead.');
  expect(box()).toHaveFocus();
  expect(mocks.invoke).not.toHaveBeenCalled();
});

it('says so when nothing was copied', async () => {
  clipboard.readText.mockResolvedValue('  ');
  press('Paste the review');
  expect(await screen.findByRole('alert')).toHaveTextContent('Copy the review first, then press this again.');
});

it('waits for the button when a review is typed', async () => {
  type();
  expect(mocks.invoke).not.toHaveBeenCalled();
  press('Write a reply');
  await reply();
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
});

it('does not write by itself when text is pasted into the middle of a review', () => {
  type('Lovely place. ');
  box().setSelectionRange(14, 14);
  fireEvent.paste(box(), { clipboardData: { getData: () => 'And the sauna!' } });
  type('Lovely place. And the sauna!');
  expect(mocks.invoke).not.toHaveBeenCalled();
});

it('asks for the words when a link is pasted', async () => {
  paste('https://maps.app.goo.gl/abc');
  expect(await screen.findByRole('alert')).toHaveTextContent('That’s a link. Copy the words of the review instead.');
  expect(mocks.invoke).not.toHaveBeenCalled();
});

it('copies the reply and says where it goes', async () => {
  paste();
  fireEvent.change(await reply(), { target: { value: 'Tack, Anna!' } });
  press('Copy reply');
  await waitFor(() => expect(clipboard.writeText).toHaveBeenCalledWith('Tack, Anna!'));
  expect(await screen.findByText('Copied. Now post it under the review.')).toBeInTheDocument();
});

const links = (list: string) => within(screen.getByRole('list', { name: list })).getAllByRole('link').map(link => {
  expect(link).toHaveAttribute('target', '_blank');
  expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  return [link.textContent, link.getAttribute('href')];
});
const READ = 'Open your reviews';
const POST = 'Post your reply';

it('opens the property’s own reviews', () => {
  Object.assign(mocks, { google: 'https://g.page/r/CVNbTYof7at3EBM/review', page: 'https://www.booking.com/hotel/se/gransang-loft-house.html' });
  view.rerender(ui());
  expect(links(READ)).toEqual([
    ['Google', 'https://www.google.com/search?q=Grans%C3%A4ng%20Loft%20House#lrd=0x0:0x77abed1f8a4d5b53,1,,,'],
    ['Booking.com', 'https://www.booking.com/hotel/se/gransang-loft-house.html#tab-reviews'],
    ['Airbnb', 'https://www.airbnb.com/progress/reviews'],
  ]);
  expect(screen.queryByRole('link', { name: 'Add your Booking.com page' })).not.toBeInTheDocument();
});

it('asks for the Booking.com page while it only knows the sign-in', () => {
  expect(links(READ)[1]).toEqual(['Booking.com', 'https://admin.booking.com/']);
  expect(screen.getByRole('link', { name: 'Add your Booking.com page' })).toHaveAttribute('href', '/settings?tab=locations#booking-page');
});

it('leaves out a site this property doesn’t take guests from', () => {
  mocks.sites = ['airbnb', 'direct'];
  view.rerender(ui());
  expect(links(READ).map(([name]) => name)).toEqual(['Google', 'Airbnb']);
  expect(screen.queryByRole('link', { name: 'Add your Booking.com page' })).not.toBeInTheDocument();
});

it('keeps the reviews one press away for the next one', async () => {
  paste();
  await reply();
  expect(links(READ)).toHaveLength(3);
});

it('opens where a copied reply is posted, and not before', async () => {
  paste();
  await reply();
  expect(screen.queryByRole('list', { name: POST })).not.toBeInTheDocument();
  press('Copy reply');
  await screen.findByText('Copied. Now post it under the review.');
  expect(links(POST)).toEqual([
    ['Google', 'https://business.google.com/reviews'],
    ['Booking.com', 'https://admin.booking.com/'],
    ['Airbnb', 'https://www.airbnb.com/progress/reviews'],
  ]);
  fireEvent.change(screen.getByLabelText('Your reply'), { target: { value: 'Tack!' } });
  expect(screen.queryByRole('list', { name: POST })).not.toBeInTheDocument();
});

it('changes the tone afterwards, offering only the other ones', async () => {
  paste();
  await reply();
  expect(screen.queryByRole('button', { name: 'Warmer' })).not.toBeInTheDocument();
  mocks.invoke.mockResolvedValue(answer('Tack!'));
  press('Shorter');
  await waitFor(() => expect(screen.getByLabelText('Your reply')).toHaveValue('Tack!'));
  expect(sent(1).tone).toBe('short');
  expect(screen.queryByRole('button', { name: 'Shorter' })).not.toBeInTheDocument();
  press('More formal');
  await waitFor(() => expect(sent(2).tone).toBe('professional'));
});

it('keeps the host’s edited reply one press away after another version', async () => {
  paste();
  fireEvent.change(await reply(), { target: { value: 'My own words' } });
  mocks.invoke.mockResolvedValue(answer('Something else'));
  press('Try another');
  await waitFor(() => expect(screen.getByLabelText('Your reply')).toHaveValue('Something else'));
  expect(sent(1).tone).toBe('warm');
  press('Undo');
  expect(screen.getByLabelText('Your reply')).toHaveValue('My own words');
});

it('keeps the reply when another version fails', async () => {
  paste();
  await reply();
  mocks.invoke.mockResolvedValue({ data: null, error: httpError({ error: 'Busy right now. Try again in a minute.', code: 'busy' }) });
  press('Shorter');
  expect(await screen.findByRole('alert')).toHaveTextContent('Busy right now. Try again in a minute.');
  expect(screen.getByLabelText('Your reply')).toHaveValue('Tack för att du bodde hos oss!');
  expect(screen.getByRole('button', { name: 'Shorter' })).toBeInTheDocument();
});

it('offers a new reply once the review or the property is another one', async () => {
  paste();
  await reply();
  expect(screen.queryByRole('button', { name: 'Write a reply' })).not.toBeInTheDocument();
  mocks.active = 'loc-b';
  view.rerender(ui());
  press('Write a reply');
  await waitFor(() => expect(sent(1).locationId).toBe('loc-b'));
});

it('says calmly when drafts are not switched on yet, instead of a raw error', async () => {
  mocks.invoke.mockResolvedValue({ data: null, error: httpError({ error: 'x', code: 'not_configured' }) });
  paste();
  expect(await screen.findByRole('alert')).toHaveTextContent('Reply drafts are not switched on yet.');
  expect(screen.queryByText(/non-2xx|Claude/)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Write a reply' })).toBeEnabled();
});

it('goes on to the next review with an empty box, and ignores a late answer', async () => {
  paste();
  await reply();
  let late!: (value: unknown) => void;
  mocks.invoke.mockReturnValue(new Promise(resolve => { late = resolve; }));
  press('Try another');
  press('Next review');
  expect(box()).toHaveValue('');
  expect(box()).toHaveFocus();
  await act(async () => { late(answer('Too late')); });
  expect(screen.queryByLabelText('Your reply')).not.toBeInTheDocument();
});

it.each(['inactive', 'canceled', 'past_due'])('says that replies come with the plan when it is %s, without asking the server', status => {
  mocks.status = status;
  view.rerender(ui());
  expect(screen.getByText('Review replies come with your plan.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Paste the review' })).not.toBeInTheDocument();
  paste();
  expect(mocks.invoke).not.toHaveBeenCalled();
});

it('doesn’t say so while the plan is still loading', () => {
  Object.assign(mocks, { status: 'inactive', loading: true });
  view.rerender(ui());
  expect(screen.queryByText('Review replies come with your plan.')).not.toBeInTheDocument();
});
