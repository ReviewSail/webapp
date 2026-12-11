import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { PropertyClock } from './PropertyClock';

const show = (timezone: string, deviceZone = 'America/New_York') =>
  render(<MemoryRouter><PropertyClock timezone={timezone} deviceZone={deviceZone} /></MemoryRouter>);
afterEach(() => { vi.useRealTimers(); });

it('tells the time at the property and how far it is from the host’s own', () => {
  vi.useFakeTimers({ now: new Date('2026-12-10T19:40:00Z') });
  show('Europe/Stockholm');
  expect(screen.getByText('8:40 PM in Stockholm')).toBeVisible();
  expect(screen.getByText('8:40 PM in Stockholm').parentElement).toHaveTextContent(/^8:40 PM in Stockholm · 6 hours ahead of you$/);
});

it('keeps the difference short enough for a phone’s top bar', () => {
  vi.useFakeTimers({ now: new Date('2026-12-10T19:40:00Z') });
  show('America/New_York', 'Europe/Stockholm');
  // "of you" / "you" drop out below the small breakpoint; the rest always shows.
  expect(screen.getByText('6 hours behind')).toBeVisible();
  expect(screen.getByText('you')).toHaveClass('max-sm:hidden');
});

it('leaves out the difference when the host is on the property’s clock', () => {
  vi.useFakeTimers({ now: new Date('2026-12-10T19:40:00Z') });
  show('Europe/Stockholm', 'Europe/Stockholm');
  expect(screen.getByText('8:40 PM in Stockholm').parentElement).toHaveTextContent(/^8:40 PM in Stockholm$/);
});

it('keeps the time current', () => {
  vi.useFakeTimers({ now: new Date('2026-12-10T19:40:30Z') });
  show('Europe/Stockholm');
  act(() => { vi.advanceTimersByTime(60_000); });
  expect(screen.getByText('8:41 PM in Stockholm')).toBeVisible();
});

it('asks for the country of a property with none chosen', () => {
  show('UTC');
  // Text, not a link: the clock sits inside the property menu's button.
  expect(screen.getByText('Set where the property is')).toBeVisible();
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
});
