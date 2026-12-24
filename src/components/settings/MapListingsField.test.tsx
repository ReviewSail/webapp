import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { MapListingsField } from './MapListingsField';
import type { PlaceKind } from '../../lib/mapListings';

function Field({ kind: first = null, timezone = 'Europe/Stockholm', onDone = () => {} }: { kind?: PlaceKind | null; timezone?: string; onDone?: (done: boolean) => void }) {
  const [kind, setKind] = useState<PlaceKind | null>(first);
  const [done, setDone] = useState(false);
  return <MemoryRouter><MapListingsField kind={kind} onKindChange={setKind} done={done} onDoneChange={value => { setDone(value); onDone(value); }} timezone={timezone} /></MemoryRouter>;
}
const links = () => screen.queryAllByRole('link').map(link => link.textContent);

it('asks what kind of place it is before saying anything else', () => {
  render(<Field />);
  expect(screen.getByRole('group', { name: 'What kind of place is it?' })).toBeVisible();
  expect(links()).toEqual([]);
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
});

it('sends the host of a private home only to the map that takes one, and says the address will show', () => {
  render(<Field />);
  fireEvent.click(screen.getByRole('radio', { name: 'A home guests rent' }));
  expect(screen.getByText(/Google doesn’t accept vacation homes/)).toBeVisible();
  expect(links()).toEqual(['Add it to OpenStreetMap', 'Write replies to your reviews']);
  expect(screen.getByText(/Anyone can then see your address/)).toBeVisible();
  // It is optional, so there is nothing to tick off.
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
});

it('shows a guesthouse or hotel the free maps, each in a new tab', () => {
  render(<Field />);
  fireEvent.click(screen.getByRole('radio', { name: 'A guesthouse or hotel' }));
  expect(links()).toEqual(['Add it to Google', 'Add it to Apple Maps', 'Add it to OpenStreetMap']);
  for (const link of screen.getAllByRole('link')) {
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  }
});

it('offers MapQuest, with its cost, only for a place in the US', () => {
  const { unmount } = render(<Field kind="lodging" timezone="America/Chicago" />);
  expect(links()).toContain('Add it to MapQuest');
  expect(screen.getByText(/about \$150 a year/)).toBeVisible();
  unmount();
  render(<Field kind="lodging" timezone="America/Toronto" />);
  expect(links()).not.toContain('Add it to MapQuest');
});

it('lets a guesthouse or hotel stop the reminder', () => {
  const onDone = vi.fn();
  render(<Field kind="lodging" onDone={onDone} />);
  fireEvent.click(screen.getByRole('checkbox', { name: /My place is listed/ }));
  expect(onDone).toHaveBeenCalledWith(true);
});
