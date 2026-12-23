import { arrivalWaitsForMorning, displayTime, legacyWhen, minutesOf } from '../settings/CheckinSettings';
import type { CheckinChoice } from '../../lib/checkinChoice';
import { ChoiceCard } from './ChoiceCard';

/** "Check in while guests are still there?": when, in the words of the time it really goes out. */
export function CheckinStep({ choice, options, onChange, arrival, timezone, legacyDay, legacyHour }: {
  choice: CheckinChoice; options: CheckinChoice[]; onChange: (choice: CheckinChoice) => void;
  /** The usual check-in time, set in Settings. */
  arrival: string; timezone: string; legacyDay: number; legacyHour: number;
}) {
  const usual = displayTime(minutesOf(arrival));
  const late = arrivalWaitsForMorning(arrival, timezone);
  const cards: Record<CheckinChoice, [title: string, hint: string]> = {
    arrival: ['A few hours after they arrive', late
      ? `At 9 AM the next day, because your usual check-in time is ${usual}. You can change it in Settings.`
      : `Around ${displayTime(Math.max(540, minutesOf(arrival) + 120))}, 2 hours after your usual check-in time. You can change it in Settings.`],
    day2: ['The day after they arrive', '“How was your first night?”, around noon. Guests staying one night don’t get it.'],
    both: ['Both', 'The day they arrive and the day after.'],
    legacy: ['Keep the older check-in', `${legacyWhen(legacyDay, legacyHour)}.`],
    none: ['No message during the stay', 'Guests only hear from you after checkout.'],
  };
  return (
    <fieldset className="grid gap-3">
      <legend className="sr-only">When to check in</legend>
      {options.map(option => <ChoiceCard key={option} group="checkin" title={cards[option][0]} hint={cards[option][1]}
        checked={choice === option} onChoose={() => onChange(option)} />)}
    </fieldset>
  );
}
