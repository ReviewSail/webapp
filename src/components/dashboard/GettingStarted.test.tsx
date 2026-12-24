import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { GettingStarted } from './GettingStarted';
import type { Location } from '../../context/ReviewSailContext';

const mock = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock('../../context/ReviewSailContext', () => ({
  useReviewSail: () => ({ activeLocationId: 'a', updateLocationSettings: mock.update, sendTestReviewRequest: vi.fn() }),
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ session: { user: { email: 'owner@example.invalid' } } }) }));
vi.mock('../ui/Toast', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));

const items = [
  { key: 'guests' as const, label: 'Add your first guests', done: false },
  { key: 'booking' as const, label: 'Let Booking.com deliver your messages', done: false },
];
const show = () => render(<MemoryRouter><GettingStarted items={items} location={{ id: 'a', name: 'Harbour Inn', timezone: 'UTC' } as Location} /></MemoryRouter>);
beforeEach(() => mock.update.mockReset().mockResolvedValue(undefined));

it('shows how to let Booking.com deliver the messages', () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: /^Let Booking.com deliver your messages/ }));
  expect(screen.getByText(/approve emails from reviewsail\.com and links to app\.reviewsail\.com/)).toBeVisible();
  expect(screen.getByText(/Otherwise Booking\.com may hold the messages back/)).toBeVisible();
});

it('ticks it off when the host has done it', async () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: /^Let Booking.com deliver your messages/ }));
  fireEvent.click(screen.getByRole('button', { name: 'I’ve done this' }));
  await waitFor(() => expect(mock.update).toHaveBeenCalledWith('a', { bookingComReady: true }));
});

it('ticks it off for a host who doesn’t use Booking.com', async () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: /^Let Booking.com deliver your messages/ }));
  fireEvent.click(screen.getByRole('button', { name: 'I don’t use Booking.com' }));
  await waitFor(() => expect(mock.update).toHaveBeenCalledWith('a', { bookingComReady: true }));
});

it('takes the host from the reminder straight to the maps step in Settings', () => {
  render(<MemoryRouter><GettingStarted items={[{ key: 'maps', label: 'Get found on maps', done: false }]} location={{ id: 'a', name: 'Harbour Inn', timezone: 'UTC' } as Location} /></MemoryRouter>);
  expect(screen.getByRole('link', { name: /^Get found on maps/ })).toHaveAttribute('href', '/settings?tab=locations#maps');
});

it('lets the host stop the maps reminder right there, saved at once', async () => {
  render(<MemoryRouter><GettingStarted items={[{ key: 'maps', label: 'Get found on maps', done: false }]} location={{ id: 'a', name: 'Harbour Inn', timezone: 'UTC' } as Location} /></MemoryRouter>);
  for (const name of ['I’ve done this', 'Not for me']) {
    mock.update.mockClear();
    fireEvent.click(screen.getByRole('button', { name }));
    await waitFor(() => expect(mock.update).toHaveBeenCalledWith('a', { mapsDone: true }));
    await waitFor(() => expect(screen.getByRole('button', { name })).toBeEnabled());
  }
});
