import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Switch } from './Switch';

it('is named, says whether it is on, and asks for the other value', () => {
  const onChange = vi.fn();
  render(<Switch checked={false} onChange={onChange} label="Email" />);
  const toggle = screen.getByRole('switch', { name: 'Email' });
  expect(toggle).toHaveAttribute('aria-checked', 'false');
  fireEvent.click(toggle);
  expect(onChange).toHaveBeenCalledWith(true);
});

it('takes its name from the text beside it', () => {
  render(<><span id="t">Guest check-ins</span><Switch checked onChange={() => {}} labelledBy="t" /></>);
  expect(screen.getByRole('switch', { name: 'Guest check-ins' })).toHaveAttribute('aria-checked', 'true');
});

// "Off" must be as easy to see as "on": the old light grey track nearly vanished on a white card.
it('draws the off track dark enough to see', () => {
  render(<Switch checked={false} onChange={() => {}} label="Email" />);
  expect(screen.getByRole('switch').className).toContain('bg-ink-faint/80');
  expect(screen.getByRole('switch').className).not.toContain('bg-line');
});

it('stays at the saved value and takes no clicks while a change is saving', () => {
  const onChange = vi.fn();
  render(<Switch checked={false} onChange={onChange} label="Email" busy />);
  const toggle = screen.getByRole('switch');
  expect(toggle).toHaveAttribute('aria-busy', 'true');
  expect(toggle).toBeDisabled();
  fireEvent.click(toggle);
  expect(onChange).not.toHaveBeenCalled();
});
