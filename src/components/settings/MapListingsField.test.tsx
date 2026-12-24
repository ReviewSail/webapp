import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { MapListingsField } from './MapListingsField';

function Field({ onGoogle = false, timezone = 'Europe/Stockholm', name = 'Harbour Inn', onDone = () => {} }: { onGoogle?: boolean; timezone?: string; name?: string; onDone?: (done: boolean) => void }) {
  const [done, setDone] = useState(false);
  return <MapListingsField onGoogle={onGoogle} done={done} onDoneChange={value => { setDone(value); onDone(value); }} timezone={timezone} name={name} />;
}
const links = () => screen.queryAllByRole('link').map(link => link.textContent);
const blue = () => screen.getAllByRole('link').filter(link => link.className.includes('bg-brand-600')).map(link => link.textContent);

it('starts every host with Google Maps, without asking what kind of place it is', () => {
  render(<Field name="Loft & Lake" />);
  expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Start with Google Maps' })).toBeVisible();
  expect(blue()).toEqual(['Look up your place']);
  expect(screen.getByRole('link', { name: 'Look up your place' })).toHaveAttribute('href', 'https://www.google.com/maps/search/?api=1&query=Loft%20%26%20Lake');
});

it('says what to do when the place is there, and when it isn’t', () => {
  render(<Field />);
  expect(screen.getByText(/add its review link/i)).toBeVisible();
  expect(screen.getByRole('link', { name: 'add a guesthouse or hotel' })).toHaveAttribute('href', 'https://business.google.com/create');
  expect(screen.getByText(/doesn’t add homes rented out on their own/)).toBeVisible();
});

it('knows a place with a Google review link is on Google Maps already', () => {
  render(<Field onGoogle />);
  expect(screen.getByRole('heading', { name: 'You’re on Google Maps' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'See it on Google Maps' })).toBeVisible();
  expect(screen.queryByText(/doesn’t add homes/)).not.toBeInTheDocument();
  expect(links()).toEqual(['See it on Google Maps', 'Add it to Apple Maps', 'Add it to OpenStreetMap']);
});

it('says why Apple Maps and OpenStreetMap are worth adding, and which places they take', () => {
  render(<Field />);
  const more = within(screen.getByRole('region', { name: 'Then reach more guests' }));
  expect(more.getByText(/Not every guest uses Google Maps/)).toBeVisible();
  expect(more.getByText(/comes on every iPhone/)).toBeVisible();
  expect(more.getByText('For guesthouses and hotels.')).toBeVisible();
  expect(more.getByText(/hiking, cycling and travel apps/)).toBeVisible();
  expect(more.getByText('For homes too. Everyone can see the address.')).toBeVisible();
});

it('opens every map in a new tab', () => {
  render(<Field timezone="America/Chicago" />);
  for (const link of screen.getAllByRole('link')) {
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  }
});

it('offers MapQuest, with its cost, only for a place in the US', () => {
  const { unmount } = render(<Field timezone="America/Chicago" />);
  expect(links().at(-1)).toBe('MapQuest');
  expect(screen.getByText(/about \$150 a year/)).toBeVisible();
  unmount();
  render(<Field timezone="America/Toronto" />);
  expect(links()).not.toContain('MapQuest');
});

it('lets the host stop the reminder', () => {
  const onDone = vi.fn();
  render(<Field onDone={onDone} />);
  fireEvent.click(screen.getByRole('checkbox', { name: /I’m done with maps/ }));
  expect(onDone).toHaveBeenCalledWith(true);
});
