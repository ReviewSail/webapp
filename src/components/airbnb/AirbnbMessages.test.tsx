import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { AirbnbFaq, AirbnbMessages } from './AirbnbMessages';

const writeText = vi.fn();
beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});

it('shows both messages, says where they go, and copies one', async () => {
  render(<AirbnbMessages locationName="Harbour Inn" />);
  expect(screen.getByText(/Paste these into Airbnb’s messages/)).toBeVisible();
  expect(screen.getByText('Hi! Welcome to Harbour Inn. How are you settling in? If anything isn’t right, just reply here and we’ll sort it out.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Copy the after checkout message' }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Thank you for staying at Harbour Inn!')));
  expect(await screen.findByRole('button', { name: 'Copied' })).toBeVisible();
});

it('switches to Swedish', () => {
  render(<AirbnbMessages locationName="Harbour Inn" />);
  fireEvent.click(screen.getByRole('radio', { name: 'Svenska' }));
  expect(screen.getByText('Hej! Välkommen till Harbour Inn. Har ni kommit i ordning? Om något inte stämmer, svara bara här så löser vi det.')).toBeVisible();
});

it('answers why, how and what instead', () => {
  render(<AirbnbFaq />);
  fireEvent.click(screen.getByText('How does ReviewSail know a stay is from Airbnb?'));
  expect(screen.getByText(/booking reference is an Airbnb confirmation code/)).toBeVisible();
});
