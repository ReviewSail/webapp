import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import GoogleRedirect from './GoogleRedirect';
import { encodeShortId } from '../lib/shortLink';

const REQUEST_ID = 'b1b2c3d4-e5f6-4789-a0b1-c2d3e4f5a6b7';
const GOOGLE = 'https://g.page/sea-view/review';
const fixture = vi.hoisted(() => ({ rpc: vi.fn(), leave: vi.fn() }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { rpc: (...args: unknown[]) => fixture.rpc(...args) } }));
vi.mock('../lib/leavePage', () => ({ leavePage: (url: string) => fixture.leave(url) }));

const settled = (value: unknown) => Object.assign(Promise.resolve(value), { maybeSingle: () => Promise.resolve(value) });
const context = (google_place_url: string | null, found = true) => (name: string) => name === 'get_guest_feedback_context_v2'
  ? settled({ data: found ? { location_name: 'Sea View House', google_place_url } : null, error: null })
  : settled({ data: true, error: null });
const open = (code: string | null = encodeShortId(REQUEST_ID)) => render(
  <MemoryRouter initialEntries={['/g/' + code]}><Routes><Route path="/g/:code" element={<GoogleRedirect />} /></Routes></MemoryRouter>,
);

beforeEach(() => { fixture.rpc.mockReset(); fixture.leave.mockReset(); });

it('records the tap, then opens the property’s own Google link', async () => {
  fixture.rpc.mockImplementation(context(GOOGLE));
  open();
  await waitFor(() => expect(fixture.leave).toHaveBeenCalledWith(GOOGLE));
  expect(fixture.rpc).toHaveBeenCalledWith('get_guest_feedback_context_v2', { p_mode: 'request', p_target_id: REQUEST_ID });
  expect(fixture.rpc).toHaveBeenCalledWith('record_google_tap', { p_request_id: REQUEST_ID });
  expect(screen.getByText('Opening Google Maps…')).toBeInTheDocument();
});

it('still opens Google when the tap cannot be recorded', async () => {
  fixture.rpc.mockImplementation((name: string) => name === 'record_google_tap'
    ? Promise.reject(new Error('offline')) : context(GOOGLE)(name));
  open();
  await waitFor(() => expect(fixture.leave).toHaveBeenCalledWith(GOOGLE));
});

it.each([
  ['an expired or unknown stay', context(GOOGLE, false)],
  ['an unsafe stored link', context('javascript:alert(1)')],
  ['no stored link', context(null)],
])('goes nowhere for %s', async (_, reply) => {
  fixture.rpc.mockImplementation(reply);
  open();
  expect(await screen.findByText('This link is no longer available.')).toBeInTheDocument();
  expect(fixture.leave).not.toHaveBeenCalled();
  expect(fixture.rpc).not.toHaveBeenCalledWith('record_google_tap', expect.anything());
});

it('goes nowhere for a broken link, without asking the database', async () => {
  open('not-a-code');
  expect(await screen.findByText('This link is no longer available.')).toBeInTheDocument();
  expect(fixture.rpc).not.toHaveBeenCalled();
});
