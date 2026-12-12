import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it } from 'vitest';
import type { BookingSite } from '../../lib/bookingSites';
import { BookingSitesField } from './BookingSitesField';

function Field({ initial = null }: { initial?: BookingSite[] | null }) {
  const [sites, setSites] = useState<BookingSite[] | null>(initial);
  return <BookingSitesField sites={sites} onChange={setSites} />;
}

const airbnbNote = /ReviewSail sends no messages to Airbnb guests/;

it('says nothing about Airbnb until the host ticks it', () => {
  render(<Field />);
  expect(screen.queryByText(airbnbNote)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox', { name: /Booking\.com/ }));
  expect(screen.queryByText(airbnbNote)).not.toBeInTheDocument();
});

it('says Airbnb guests get no messages as soon as Airbnb is ticked', () => {
  render(<Field initial={['booking_com']} />);
  fireEvent.click(screen.getByRole('checkbox', { name: /Airbnb/ }));
  expect(screen.getByRole('note')).toHaveTextContent(
    'ReviewSail sends no messages to Airbnb guests. Their stays are kept for your records.');
});

it('tells an Airbnb-only host that none of their guests will be messaged', () => {
  render(<Field initial={['airbnb']} />);
  expect(screen.getByRole('note')).toHaveTextContent(
    'ReviewSail sends no messages to Airbnb guests, so it won’t message any of yours. Their stays are kept for your records.');
});

it('uses the same checkbox as the problem-alerts box below it', () => {
  render(<Field />);
  for (const box of screen.getAllByRole('checkbox')) expect(box).toHaveClass('h-5', 'w-5', 'accent-brand-600');
});
