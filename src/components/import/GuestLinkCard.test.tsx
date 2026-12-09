import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import GuestLinkCard from './GuestLinkCard';

const copy = vi.fn().mockResolvedValue(undefined);
const onReset = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  onReset.mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } });
});
const url = `${window.location.origin}/stay/a1b2c3d4e5f60718`;

it('shows the link, says where to paste it, and copies it', async () => {
  render(<GuestLinkCard code="a1b2c3d4e5f60718" onReset={onReset} />);
  expect(screen.getByRole('heading', { name: 'Guest details link' })).toBeVisible();
  expect(screen.getByText(url)).toBeVisible();
  expect(screen.getByText('Paste it into your booking confirmations. Guests add their own details, and ReviewSail does the rest.')).toBeVisible();
  expect(screen.getByText('Only for guests who book with you directly, not through Airbnb or Booking.com.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
  await waitFor(() => expect(copy).toHaveBeenCalledWith(url));
  expect(await screen.findByRole('button', { name: 'Copied' })).toBeVisible();
});

it('asks before replacing the link, because the old one stops working', async () => {
  render(<GuestLinkCard code="a1b2c3d4e5f60718" onReset={onReset} />);
  fireEvent.click(screen.getByRole('button', { name: 'Make a new link' }));
  expect(screen.getByText('The old link will stop working.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(onReset).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Make a new link' }));
  fireEvent.click(screen.getByRole('button', { name: 'Make new link' }));
  await waitFor(() => expect(onReset).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.queryByText('The old link will stop working.')).not.toBeInTheDocument());
});

it('says so when a new link could not be made', async () => {
  onReset.mockRejectedValue(new Error('denied'));
  render(<GuestLinkCard code="a1b2c3d4e5f60718" onReset={onReset} />);
  fireEvent.click(screen.getByRole('button', { name: 'Make a new link' }));
  fireEvent.click(screen.getByRole('button', { name: 'Make new link' }));
  expect(await screen.findByText('A new link wasn’t made. Only an admin can do this.')).toBeVisible();
});

it('shows nothing without a code', () => {
  const { container } = render(<GuestLinkCard code={null} onReset={onReset} />);
  expect(container).toBeEmptyDOMElement();
});
