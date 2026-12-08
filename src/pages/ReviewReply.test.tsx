import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import ReviewReply from './ReviewReply';

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { functions: { invoke: mocks.invoke } } }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => ({
  activeLocationId: 'loc-a', locations: [{ id: 'loc-a', name: 'Gransäng Loft House' }],
}) }));

// supabase-js reports a non-2xx answer as an error whose body sits in context.
const httpError = (body: unknown) => ({ message: 'Edge Function returned a non-2xx status code',
  context: new Response(JSON.stringify(body), { status: 503 }) });

beforeEach(() => {
  mocks.invoke.mockReset().mockResolvedValue({ data: { draft: 'Tack för att du bodde hos oss!' }, error: null });
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
  render(<ReviewReply />);
});

const paste = (text = 'Underbart loft, bastun var fantastisk.') =>
  fireEvent.change(screen.getByLabelText('The guest’s review'), { target: { value: text } });

it('asks only for the review, the stars and a tone: no topic list to fill in', () => {
  expect(screen.getByRole('heading', { name: 'Review replies' })).toBeInTheDocument();
  expect(screen.queryByText(/Review Topic/i)).not.toBeInTheDocument();
  expect(screen.getByRole('radiogroup', { name: 'Stars they gave (optional)' })).toBeInTheDocument();
  expect(screen.getByRole('radio', { name: 'Warm' })).toBeChecked();
  expect(screen.getByText(/same language as the review/i)).toBeInTheDocument();
});

it('waits for a review before it can write', () => {
  expect(screen.getByRole('button', { name: 'Write a reply' })).toBeDisabled();
  paste();
  expect(screen.getByRole('button', { name: 'Write a reply' })).toBeEnabled();
});

it('sends the property, review, stars and tone, then shows an editable reply to copy', async () => {
  paste();
  fireEvent.click(screen.getByRole('radio', { name: '5 stars' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Short' }));
  fireEvent.click(screen.getByRole('button', { name: 'Write a reply' }));
  expect(mocks.invoke).toHaveBeenCalledWith('generate-review-reply', { body: {
    locationId: 'loc-a', reviewText: 'Underbart loft, bastun var fantastisk.', rating: 5, tone: 'short',
  } });
  const reply = await screen.findByLabelText('Your reply');
  expect(reply).toHaveValue('Tack för att du bodde hos oss!');
  fireEvent.click(screen.getByRole('button', { name: 'Copy reply' }));
  await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith('Tack för att du bodde hos oss!'));
  expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
});

it('says calmly when drafts are not switched on yet, instead of a raw error', async () => {
  mocks.invoke.mockResolvedValue({ data: null, error: httpError({ error: 'x', code: 'not_configured' }) });
  paste();
  fireEvent.click(screen.getByRole('button', { name: 'Write a reply' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Reply drafts are not switched on yet.');
  expect(screen.queryByText(/non-2xx/)).not.toBeInTheDocument();
});

it('shows the server’s own plain message for other problems', async () => {
  mocks.invoke.mockResolvedValue({ data: null, error: httpError({ error: 'Claude is busy right now. Try again in a minute.', code: 'busy' }) });
  paste();
  fireEvent.click(screen.getByRole('button', { name: 'Write a reply' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Claude is busy right now. Try again in a minute.');
});

it('can start over', async () => {
  paste();
  fireEvent.click(screen.getByRole('button', { name: 'Write a reply' }));
  await screen.findByLabelText('Your reply');
  fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
  expect(screen.queryByLabelText('Your reply')).not.toBeInTheDocument();
  expect(screen.getByLabelText('The guest’s review')).toHaveValue('');
});
