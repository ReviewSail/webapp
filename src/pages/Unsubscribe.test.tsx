import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import Unsubscribe from './Unsubscribe';
import { StopMessagesLink } from '../components/guest/StopMessagesLink';
import { encodeRequestId } from '../lib/shortLink';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('../integrations/supabase/client', () => ({ supabase: { rpc } }));

const REQUEST = '03d364c0-b5e9-4692-929c-bdb891fcd3f2';

const open = (path: string) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/unsubscribe" element={<Unsubscribe />} />
      <Route path="/u/:code" element={<Unsubscribe />} />
    </Routes>
  </MemoryRouter>,
);

beforeEach(() => { rpc.mockReset().mockResolvedValue({ error: null }); });

it('asks for one tap before stopping messages from a short text link', async () => {
  open(`/u/${encodeRequestId(REQUEST)}`);
  expect(screen.getByRole('heading', { name: 'Stop messages?' })).toBeInTheDocument();
  // Link checkers and previews open links without anyone tapping.
  expect(rpc).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Stop messages' }));
  expect(await screen.findByRole('heading', { name: 'Unsubscribed' })).toBeInTheDocument();
  expect(rpc).toHaveBeenCalledWith('submit_opt_out', { p_request_id: REQUEST });
  expect(screen.getByText('You won’t get any more messages about your stay, by text or email.')).toBeInTheDocument();
});

it('still stops messages straight away from an email link', async () => {
  open(`/unsubscribe?request_id=${REQUEST}`);
  expect(await screen.findByRole('heading', { name: 'Unsubscribed' })).toBeInTheDocument();
  expect(rpc).toHaveBeenCalledWith('submit_opt_out', { p_request_id: REQUEST });
});

it('says plainly when a short link is broken', () => {
  open('/u/not-a-code');
  expect(screen.getByText(/This link is missing its reference/)).toBeInTheDocument();
  expect(screen.queryByText(/reply STOP/i)).not.toBeInTheDocument();
  expect(rpc).not.toHaveBeenCalled();
});

it('gives guest pages a quiet link to stop messages', () => {
  render(<MemoryRouter><StopMessagesLink requestId={REQUEST} /></MemoryRouter>);
  expect(screen.getByRole('link', { name: 'Stop messages' }))
    .toHaveAttribute('href', `/u/${encodeRequestId(REQUEST)}`);
});

it('shows no stop link without a guest request', () => {
  const { container } = render(<MemoryRouter><StopMessagesLink requestId={null} /></MemoryRouter>);
  expect(container).toBeEmptyDOMElement();
});
