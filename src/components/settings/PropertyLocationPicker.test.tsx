import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { PropertyLocationPicker } from './PropertyLocationPicker';

const december = new Date('2026-12-10T19:40:00Z');

function Picker({ start, device = 'America/New_York', onChange = vi.fn() }: { start: string; device?: string; onChange?: (zone: string) => void }) {
  const [zone, setZone] = useState(start);
  return <PropertyLocationPicker timezone={zone} deviceZone={device} now={december}
    onChange={next => { onChange(next); setZone(next); }} />;
}

it('shows the country of the saved zone and the time there, against the host’s own clock', () => {
  render(<Picker start="Europe/Stockholm" />);
  expect(screen.getByLabelText('Country')).toHaveValue('SE');
  expect(screen.queryByLabelText('Time zone')).not.toBeInTheDocument();
  expect(screen.getByText('It’s 8:40 PM there, 6 hours ahead of you.')).toBeVisible();
});

it('says only the time there when the host is on the same clock', () => {
  render(<Picker start="Europe/Stockholm" device="Europe/Stockholm" />);
  expect(screen.getByText('It’s 8:40 PM there.')).toBeVisible();
});

it('asks for the country when no zone has been chosen, and never guesses the host’s', () => {
  const onChange = vi.fn();
  render(<Picker start="UTC" onChange={onChange} />);
  expect(screen.getByLabelText('Country')).toHaveValue('');
  expect(screen.getByText('Choose the country, so messages go out on the property’s local time.')).toBeVisible();
  expect(onChange).not.toHaveBeenCalled();
});

it('sets the zone straight away for a country with one clock', () => {
  const onChange = vi.fn();
  render(<Picker start="UTC" onChange={onChange} />);
  fireEvent.change(screen.getByLabelText('Country'), { target: { value: 'SE' } });
  expect(onChange).toHaveBeenCalledWith('Europe/Stockholm');
  expect(screen.getByText('It’s 8:40 PM there, 6 hours ahead of you.')).toBeVisible();
});

it('asks which part of a country with several clocks, and sets nothing until then', () => {
  const onChange = vi.fn();
  render(<Picker start="Europe/Stockholm" onChange={onChange} />);
  fireEvent.change(screen.getByLabelText('Country'), { target: { value: 'US' } });
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Time zone')).toHaveValue('');
  expect(screen.getByText('Choose the time zone the property is in.')).toBeVisible();
  expect(screen.getByRole('option', { name: /^Pacific Time \(Los Angeles, San Francisco, Seattle\) · 11:40 AM now$/ })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Time zone'), { target: { value: 'America/Los_Angeles' } });
  expect(onChange).toHaveBeenCalledWith('America/Los_Angeles');
  expect(screen.getByText('It’s 11:40 AM there, 3 hours behind you.')).toBeVisible();
});

it('shows a zone saved under an older name as its choice, without changing it', () => {
  const onChange = vi.fn();
  render(<Picker start="US/Pacific" onChange={onChange} />);
  expect(screen.getByLabelText('Country')).toHaveValue('US');
  expect(screen.getByLabelText('Time zone')).toHaveValue('America/Los_Angeles');
  expect(onChange).not.toHaveBeenCalled();
});
