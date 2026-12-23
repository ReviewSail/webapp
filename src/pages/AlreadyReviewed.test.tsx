import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import AlreadyReviewed from './AlreadyReviewed';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('../integrations/supabase/client', () => ({ supabase: { rpc } }));

const REQUEST = '03d364c0-b5e9-4692-929c-bdb891fcd3f2';
const open = (query = `?request_id=${REQUEST}`) => render(
  <MemoryRouter initialEntries={[`/already-reviewed${query}`]}><AlreadyReviewed /></MemoryRouter>,
);
const yes = () => screen.getByRole('button', { name: 'Yes, I’ve left a review' });

beforeEach(() => { rpc.mockReset().mockResolvedValue({ data: true, error: null }); });

it('records nothing until the guest taps', async () => {
  open();
  expect(screen.getByRole('heading', { name: 'Already left a review?' })).toBeInTheDocument();
  // Mail scanners, link checkers and previews open links without anyone tapping.
  await act(async () => {});
  expect(rpc).not.toHaveBeenCalled();
  fireEvent.click(yes());
  expect(await screen.findByRole('heading', { name: 'Already Reviewed!' })).toBeInTheDocument();
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith('record_request_event', { p_request_id: REQUEST, p_event: 'already_reviewed' });
});

it('never thanks the guest when saving failed', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  rpc.mockResolvedValue({ data: null, error: new Error('Not saved') });
  open();
  fireEvent.click(yes());
  expect(await screen.findByText('Not saved')).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Already Reviewed!' })).not.toBeInTheDocument();
});

it('says plainly when the link is missing its reference', () => {
  open('');
  expect(screen.getByText(/This link is missing its reference/)).toBeInTheDocument();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  expect(rpc).not.toHaveBeenCalled();
});
