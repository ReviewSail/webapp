import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import GuestStay from './GuestStay';

const fixture = vi.hoisted(() => ({ rpc: vi.fn(), context: null as any, outcome: 'added' }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { rpc: fixture.rpc } }));

const code = 'a1b2c3d4e5f60718';
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-09T12:00:00Z'));
  fixture.context = { location_name: 'Gransäng Loft House' };
  fixture.outcome = 'added';
  fixture.rpc.mockReset().mockImplementation((name: string) => name === 'add_stay_from_guest_link'
    ? Promise.resolve({ data: { status: fixture.outcome }, error: null })
    : { maybeSingle: () => Promise.resolve({ data: fixture.context, error: null }) });
});
afterEach(() => vi.useRealTimers());

function open(path = `/stay/${code}`) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[path]}><Routes><Route path="/stay/:code" element={<GuestStay />} /></Routes></MemoryRouter>
  </QueryClientProvider>);
}
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const fillStay = () => {
  fill('First name', 'Ada');
  fill('Last name', 'Lovelace');
  fill('Email', 'ada@example.com');
  fill('Check-in', '2026-12-20');
  fill('Check-out', '2026-12-23');
};

it('names the property and says plainly what the guest will get', async () => {
  open();
  expect(await screen.findByRole('heading', { name: 'Your stay at Gransäng Loft House' })).toBeVisible();
  expect(fixture.rpc).toHaveBeenCalledWith('get_guest_link_context', { p_code: code });
  expect(screen.getByText('Gransäng Loft House will send you a short message during or after your stay. You can stop them any time.')).toBeVisible();
});

it('adds the stay and thanks the guest by name', async () => {
  open();
  await screen.findByLabelText('First name');
  fillStay();
  fill('Phone (optional)', '+46 70 123 45 67');
  fireEvent.click(screen.getByRole('button', { name: 'Send my details' }));
  await waitFor(() => expect(fixture.rpc).toHaveBeenCalledWith('add_stay_from_guest_link', {
    p_code: code, p_first_name: 'Ada', p_last_name: 'Lovelace', p_email: 'ada@example.com',
    p_phone: '+46 70 123 45 67', p_checkin: '2026-12-20', p_checkout: '2026-12-23',
  }));
  expect(await screen.findByRole('heading', { name: 'Thanks, Ada. You’re all set.' })).toBeVisible();
});

it('shows what to fix and sends nothing until it is fixed', async () => {
  open();
  await screen.findByLabelText('First name');
  fillStay();
  fill('Check-out', '2026-12-19');
  fireEvent.click(screen.getByRole('button', { name: 'Send my details' }));
  expect(await screen.findByText('Check-out must be on or after check-in.')).toBeVisible();
  expect(fixture.rpc).not.toHaveBeenCalledWith('add_stay_from_guest_link', expect.anything());
});

it('says when the link no longer works', async () => {
  fixture.context = null;
  open();
  expect(await screen.findByRole('heading', { name: 'This link isn’t working' })).toBeVisible();
  expect(screen.getByText('Ask your host for a new one.')).toBeVisible();
  expect(screen.queryByLabelText('First name')).not.toBeInTheDocument();
});

it('says when too many guests have signed up today', async () => {
  fixture.outcome = 'busy';
  open();
  await screen.findByLabelText('First name');
  fillStay();
  fireEvent.click(screen.getByRole('button', { name: 'Send my details' }));
  expect(await screen.findByText('This link has had too many sign-ups today. Try again tomorrow, or contact your host.')).toBeVisible();
});

it('lets the guest try again after an error', async () => {
  fixture.rpc.mockImplementation((name: string) => name === 'add_stay_from_guest_link'
    ? Promise.resolve({ data: null, error: { message: 'network' } })
    : { maybeSingle: () => Promise.resolve({ data: fixture.context, error: null }) });
  open();
  await screen.findByLabelText('First name');
  fillStay();
  fireEvent.click(screen.getByRole('button', { name: 'Send my details' }));
  expect(await screen.findByText('Your details weren’t sent. Check them and try again.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Send my details' })).toBeEnabled();
});
