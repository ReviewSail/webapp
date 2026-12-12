import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { CheckinSettings, type ScheduleMode } from './CheckinSettings';

function Panel(props: { on?: boolean; mode?: ScheduleMode; arrival?: string; wording?: string; onEditWording?: () => void; legacyDay?: number; timezone?: string; deviceZone?: string }) {
  const [enabled, setEnabled] = useState(props.on ?? true);
  const [mode, setMode] = useState<ScheduleMode>(props.mode ?? 'both');
  const [arrival, setArrival] = useState(props.arrival ?? '16:00');
  return <CheckinSettings enabled={enabled} setEnabled={setEnabled} mode={mode} setMode={setMode}
    arrival={arrival} setArrival={setArrival} timezone={props.timezone ?? 'America/New_York'} deviceZone={props.deviceZone ?? 'America/New_York'}
    legacyDay={props.legacyDay ?? 2} legacyHour={10}
    locationName="Harbour Inn" checkinWording={props.wording} onEditWording={props.onEditWording} />;
}

it('names each choice by when it goes', () => {
  render(<Panel />);
  expect(screen.getByRole('radio', { name: /^Arrival day/ })).toHaveAccessibleDescription('2 hours after check-in');
  expect(screen.getByRole('radio', { name: /^Next day/ })).toHaveAccessibleDescription('Around noon');
  expect(screen.getByRole('radio', { name: /^Both/ })).toBeChecked();
  expect(screen.queryByText(/Day 2/)).not.toBeInTheDocument();
});

it('previews each message with its time and the words guests get', () => {
  render(<Panel />);
  expect(screen.getByText('Friday, 6:00 PM')).toBeVisible();
  expect(screen.getByText('“Hi Anna! How are you settling in? Need anything? Ask your host.”')).toBeVisible();
  expect(screen.getByText('Saturday, 12:00 PM')).toBeVisible();
  expect(screen.getByText(/How was your first night\?/)).toBeVisible();
});

it('previews the host’s own wording', () => {
  render(<Panel wording="Hej {firstName}! Välkommen till {locationName}." />);
  expect(screen.getAllByText('“Hej Anna! Välkommen till Harbour Inn.”')).toHaveLength(2);
});

it('says the rules in plain words', () => {
  render(<Panel />);
  expect(screen.getByText(/Nothing is sent between 8 PM and 9 AM\./)).toBeVisible();
  expect(screen.getByText(/One-night stays get only the arrival check-in\./)).toBeVisible();
  expect(screen.getByText(/If a booking has its own arrival time, that’s used instead\./)).toBeVisible();
  expect(screen.getByText(/Times are New York time\./)).toBeVisible();
  expect(screen.queryByText(/scheduled run|takes precedence/)).not.toBeInTheDocument();
});

it('says how far the property’s times are from the host’s own', () => {
  // Neither zone changes its clocks, so this holds all year.
  render(<Panel timezone="Asia/Tokyo" deviceZone="Asia/Kolkata" />);
  expect(screen.getByText(/Times are Tokyo time \(3 hours 30 minutes ahead of you\)\./)).toBeVisible();
});

it('shows one example stay, with nothing to set', () => {
  // A 1-or-2-night menu here read like a setting. The one-night rule is a sentence instead.
  render(<Panel />);
  expect(screen.getByText('Example: a guest arriving Friday, staying 2 nights')).toBeVisible();
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
});

it('stretches the example stay to reach an older check-in set for a later day', () => {
  render(<Panel mode="legacy" legacyDay={3} />);
  expect(screen.getByText('Example: a guest arriving Friday, staying 3 nights')).toBeVisible();
  expect(screen.getByText('Sunday, 10:00 AM')).toBeVisible();
});

it('says a one-night stay gets nothing when only the next day is chosen', () => {
  render(<Panel mode="day2" />);
  expect(screen.getByText(/One-night stays get no check-in\./)).toBeVisible();
});

it('says plainly when check-ins are off', () => {
  render(<Panel on={false} />);
  expect(screen.getByText('Guests get no message during their stay.')).toBeVisible();
  expect(screen.queryByText(/^Example:/)).not.toBeInTheDocument();
});

it('links to the wording where it can be changed', () => {
  const edit = vi.fn();
  render(<Panel onEditWording={edit} />);
  fireEvent.click(screen.getByRole('button', { name: 'Change the wording' }));
  expect(edit).toHaveBeenCalled();
});

it('says where the wording is changed when there is no link', () => {
  render(<Panel />);
  expect(screen.getByText('You can change the wording later in Settings → Messages.')).toBeVisible();
});

it('keeps the quiet-hours and arrival-time rules to the new schedules', () => {
  // The old schedule sends at the property's send hour, whatever it is.
  render(<Panel mode="legacy" />);
  expect(screen.queryByText(/Nothing is sent between 8 PM and 9 AM/)).not.toBeInTheDocument();
  expect(screen.queryByText(/its own arrival time/)).not.toBeInTheDocument();
});

it('previews the older check-in on a weekday, like the newer ones', () => {
  render(<Panel mode="legacy" />);
  expect(screen.getByText('Saturday, 10:00 AM')).toBeVisible();
  expect(screen.getByText(/How is your stay going\?/)).toBeVisible();
  expect(screen.queryByText(/^Day 2/)).not.toBeInTheDocument();
});

it('lists the older check-in after the newer choices, not among them', () => {
  render(<Panel mode="legacy" />);
  const radios = ['Arrival day', 'Next day', 'Both', 'Older check-in'].map(name => screen.getByRole('radio', { name }));
  radios.slice(1).forEach((radio, i) =>
    expect(radios[i].compareDocumentPosition(radio) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy());
});

it('turns check-ins on and off with a switch, like Email and Text messages', () => {
  render(<Panel />);
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  const toggle = screen.getByRole('switch', { name: 'Guest check-ins' });
  expect(toggle).toHaveAttribute('aria-checked', 'true');
  fireEvent.click(toggle);
  expect(screen.getByRole('switch', { name: 'Guest check-ins' })).toHaveAttribute('aria-checked', 'false');
  expect(screen.getByText('Guests get no message during their stay.')).toBeVisible();
});

it('says why a late check-in leaves one message, the next morning', () => {
  render(<Panel mode="both" arrival="19:00" />);
  expect(screen.getByText('Saturday, 9:00 AM')).toBeVisible();
  expect(screen.getByText(/With a 7:00 PM check-in, the arrival check-in would land in those hours, so guests get one check-in instead, at 9 AM the next day\. One-night stays get none\./)).toBeVisible();
  expect(screen.queryByText(/One-night stays get only the arrival check-in/)).not.toBeInTheDocument();
});

it('says a late arrival-day check-in waits for the morning', () => {
  render(<Panel mode="arrival" arrival="19:00" />);
  expect(screen.getByText(/With a 7:00 PM check-in, the arrival check-in would land in those hours, so it goes at 9 AM the next day\. One-night stays get none\./)).toBeVisible();
});

it('adds no late note when the check-in lands before 8 PM, or only the next day is chosen', () => {
  const view = render(<Panel mode="both" arrival="16:00" />);
  expect(screen.queryByText(/would land in those hours/)).not.toBeInTheDocument();
  view.unmount();
  render(<Panel mode="day2" arrival="19:00" />);
  expect(screen.queryByText(/would land in those hours/)).not.toBeInTheDocument();
});
