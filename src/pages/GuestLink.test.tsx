import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import GuestLink from './GuestLink';
import { encodeRequestId } from '../lib/shortLink';

const fixture = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { rpc: fixture.rpc } }));
// The feedback page has its own tests; here it only has to appear.
vi.mock('./FeedbackGate', () => ({ default: () => <p>Feedback page</p> }));

const REQUEST_ID = '03d364c0-b5e9-4692-929c-bdb891fcd3f2';
const OLD = encodeRequestId(REQUEST_ID)!;
const reply = (value: { data: unknown; error: unknown }) => ({ maybeSingle: () => Promise.resolve(value) });

function Landed() {
  const location = useLocation();
  return <p>Landed on {location.pathname + location.search}</p>;
}

function open(path: string) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[path]}><Routes>
      <Route path="/r/:code" element={<GuestLink />} />
      <Route path="*" element={<Landed />} />
    </Routes></MemoryRouter>
  </QueryClientProvider>);
}

beforeEach(() => fixture.rpc.mockReset());

it.each([
  ['google', `/g/${OLD}`],
  ['stop', `/u/${OLD}`],
  ['help', `/help/stay/${OLD}`],
  ['reviewed', `/already-reviewed?request_id=${REQUEST_ID}`],
])('opens the %s page a short code stands for', async (page, path) => {
  fixture.rpc.mockReturnValue(reply({ data: { request_id: REQUEST_ID, page }, error: null }));
  open('/r/K7pQ2xMa9Z');
  expect(await screen.findByText(`Landed on ${path}`)).toBeInTheDocument();
  expect(fixture.rpc).toHaveBeenCalledWith('open_guest_link', { p_code: 'K7pQ2xMa9Z' });
});

it('opens the feedback page for a short review code, through the old address', async () => {
  fixture.rpc.mockReturnValue(reply({ data: { request_id: REQUEST_ID, page: 'review' }, error: null }));
  open('/r/K7pQ2xMa9Z');
  expect(await screen.findByText('Feedback page')).toBeInTheDocument();
  expect(fixture.rpc).toHaveBeenCalledTimes(1);
});

it('still opens the feedback page for an old 22-character link, without a lookup', async () => {
  open(`/r/${OLD}`);
  expect(await screen.findByText('Feedback page')).toBeInTheDocument();
  expect(fixture.rpc).not.toHaveBeenCalled();
});

it('says so for a short code that opens nothing', async () => {
  fixture.rpc.mockReturnValue(reply({ data: null, error: null }));
  open('/r/K7pQ2xMa9Z');
  expect(await screen.findByText('This link is not valid.')).toBeInTheDocument();
});

it('says so for a page it does not know', async () => {
  fixture.rpc.mockReturnValue(reply({ data: { request_id: REQUEST_ID, page: 'admin' }, error: null }));
  open('/r/K7pQ2xMa9Z');
  expect(await screen.findByText('This link is not valid.')).toBeInTheDocument();
});

it('offers to try again when the lookup fails', async () => {
  fixture.rpc.mockReturnValueOnce(reply({ data: null, error: { message: 'offline' } }))
    .mockReturnValue(reply({ data: { request_id: REQUEST_ID, page: 'stop' }, error: null }));
  open('/r/K7pQ2xMa9Z');
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.getByText(`Landed on /u/${OLD}`)).toBeInTheDocument());
});
