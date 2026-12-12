import { useId, useState } from 'react';
import { CHECKIN_WORDING, fillCheckin } from '../../../supabase/functions/process-reviews/textRules';
import { browserTimezone } from '../../lib/timezones';
import { differenceFromYou, placeName } from '../../lib/propertyTime';
import { Notice } from '../ui/Notice';
import { Switch } from '../ui/Switch';

export type ScheduleMode = 'legacy' | 'both' | 'arrival' | 'day2';
// Named by when each message goes, the way a host thinks of the stay.
const options = [
  ['arrival', 'Arrival day', '2 hours after check-in'],
  ['day2', 'Next day', 'Around noon'],
  ['both', 'Both', 'Arrival day and the next day'],
] as const;

export type PreviewEvent = { day: string; time: string; question: 'arrival' | 'first_night' | 'general' };

function legacyHourLabel(hour: number) {
  return `${hour % 12 || 12} ${hour >= 12 ? 'pm' : 'am'}`;
}

/** The older schedule in words: day N of the stay is N - 1 days after arrival. */
function legacyWhen(day: number, hour: number) {
  const after = day === 2 ? 'The day after arrival' : `${day - 1} days after arrival`;
  return `${after} at ${legacyHourLabel(hour)}, asking how the stay is going`;
}

// The preview's example stay arrives on a Friday.
const WEEK_FROM_FRIDAY = ['Friday', 'Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'];

function displayTime(minutes: number) {
  const hours = Math.floor(minutes / 60);
  return `${hours % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${hours >= 12 ? 'PM' : 'AM'}`;
}

/** "16:00" as minutes after midnight. */
const minutesOf = (time: string) => {
  const [hour, minute] = time.split(':').map(Number);
  return hour * 60 + minute;
};
/** The arrival check-in is due two hours after the usual check-in time. */
const arrivalDue = (arrival: string) => minutesOf(arrival) + 120;

/**
 * Whether the arrival-day check-in lands in quiet hours and waits for 9 AM the
 * next day. Same rule as the database (public.message_send_is_due).
 */
export function arrivalWaitsForMorning(arrival: string, timezone = 'UTC'): boolean {
  const due = arrivalDue(arrival);
  // In half-hour and quarter-hour zones the hourly worker runs off the local hour.
  const example = new Date();
  example.setUTCMinutes(0, 0, 0);
  let workerMinute = 0;
  try {
    workerMinute = Number(
      new Intl.DateTimeFormat('en-US', { timeZone: timezone, minute: 'numeric' }).format(example),
    );
  } catch {
    /* A legacy property may still need a valid timezone. */
  }
  const nextRun = due + ((workerMinute - (due % 60) + 60) % 60);
  return nextRun >= 20 * 60;
}

/** What a guest gets during a stay, in one line, for setup's "What each guest gets". */
export function checkinSummary(mode: ScheduleMode, arrival: string, timezone = 'UTC'): string {
  if (mode === 'legacy') return 'A check-in';
  if (mode === 'day2') return 'A check-in the day after arrival';
  const late = arrivalWaitsForMorning(arrival, timezone);
  if (mode === 'arrival') return late ? 'A check-in, the morning after arrival' : 'A check-in on arrival day';
  return late ? 'One check-in, the morning after arrival' : 'Two check-ins: arrival day and the next day';
}

export function previewStay(
  mode: ScheduleMode,
  arrival: string,
  nights: number,
  legacyDay: number,
  legacyHour: number,
  timezone = 'UTC',
): PreviewEvent[] {
  const due = arrivalDue(arrival);
  const nextDay = arrivalWaitsForMorning(arrival, timezone);
  const arrivalDay = nextDay ? 1 : 0;
  const events: PreviewEvent[] = [];
  if (mode === 'legacy') {
    if (legacyDay <= nights)
      events.push({ day: WEEK_FROM_FRIDAY[(legacyDay - 1) % 7], time: displayTime(legacyHour * 60), question: 'general' });
  } else {
    if (mode !== 'day2' && arrivalDay < nights) {
      events.push({
        day: nextDay ? 'Saturday' : 'Friday',
        time: displayTime(nextDay ? 540 : Math.max(540, due)),
        question: 'arrival',
      });
    }
    if (mode !== 'arrival' && nights > 1 && !(mode === 'both' && nextDay))
      events.push({ day: 'Saturday', time: '12:00 PM', question: 'first_night' });
  }
  return events;
}

/** "Stockholm time", with how far that is from the host's own clock when it differs. */
function timeOf(timezone: string, deviceZone: string) {
  const difference = differenceFromYou(timezone, deviceZone);
  return `${placeName(timezone)} time${difference ? ` (${difference})` : ''}`;
}

type Props = {
  enabled: boolean;
  setEnabled: (v: boolean) => void;
  mode: ScheduleMode;
  setMode: (v: ScheduleMode) => void;
  arrival: string;
  setArrival: (v: string) => void;
  timezone: string;
  /** The host's own clock; for tests. */
  deviceZone?: string;
  legacyDay: number;
  legacyHour: number;
  /** Keep the property's older schedule as a choice, after the newer ones. */
  offerLegacy?: boolean;
  /** For the preview: the property's name and the host's own wording, if any. */
  locationName?: string;
  checkinWording?: string;
  /** Opens the wording editor; without it the panel says where to find it. */
  onEditWording?: () => void;
  /** Starts with the example stay hidden behind "Show example" (Settings); setup shows it open. */
  exampleCollapsed?: boolean;
};

export function CheckinSettings(p: Props) {
  const id = useId();
  const [showExample, setShowExample] = useState(!p.exampleCollapsed);
  // One example stay, long enough for every message the choice sends. It used
  // to be a 1-or-2-night menu, which hosts read as a setting; the one-night
  // rule is said in words below instead.
  const nights = p.mode === 'legacy' ? Math.max(2, p.legacyDay) : 2;
  const events = p.enabled
    ? previewStay(p.mode, p.arrival, nights, p.legacyDay, p.legacyHour, p.timezone)
    : [];
  const wording = p.checkinWording?.trim() || CHECKIN_WORDING;
  const message = (question: PreviewEvent['question']) =>
    `“${fillCheckin(wording, { firstName: 'Anna', locationName: p.locationName?.trim() || 'your property', question })}”`;
  // A late check-in pushes the arrival message into quiet hours. Say so, or
  // the example's single morning message looks like a mistake.
  const late = (p.mode === 'both' || p.mode === 'arrival') && arrivalWaitsForMorning(p.arrival, p.timezone);
  const lateNote = late
    ? ` With a ${displayTime(minutesOf(p.arrival))} check-in, the arrival check-in would land in those hours, so ${
      p.mode === 'both' ? 'guests get one check-in instead,' : 'it goes'} at 9 AM the next day. One-night stays get none.`
    : '';
  const oneNight = late ? lateNote
    : p.mode === 'both' ? ' One-night stays get only the arrival check-in.'
    : p.mode === 'day2' ? ' One-night stays get no check-in.' : '';
  // The older schedule comes last and on its own row: it is the exception,
  // kept so a property that has it can see it ticked and come back to it.
  const choices = [
    ...options,
    ...(p.offerLegacy || p.mode === 'legacy'
      ? [['legacy', 'Older check-in', legacyWhen(p.legacyDay, p.legacyHour)] as const]
      : []),
  ];
  return (
    <section
      aria-label="Guest check-ins"
      className="space-y-4 rounded-xl border border-line bg-canvas p-4"
    >
      {/* A switch, like Email and Text messages in the same settings. */}
      <div className="flex items-center justify-between gap-3">
        <span id={`${id}-on`} className="font-semibold">Guest check-ins</span>
        <Switch checked={p.enabled} onChange={p.setEnabled} labelledBy={`${id}-on`} />
      </div>
      {!p.enabled && <p className="text-sm text-ink-muted">Guests get no message during their stay.</p>}
      {p.enabled && (
        <>
          <fieldset className="space-y-3">
            <legend className="mb-2 text-sm">When to check in</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {choices.map(([value, label, hint]) => (
                <label
                  key={value}
                  className={`flex min-h-11 cursor-pointer items-start gap-2 rounded-lg border px-3 py-2.5 text-sm ${value === 'legacy' ? 'sm:col-span-3' : ''} ${p.mode === value ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-line bg-card'}`}
                >
                  <input
                    type="radio"
                    name="stay-schedule"
                    className="mt-0.5"
                    checked={p.mode === value}
                    onChange={() => p.setMode(value)}
                    aria-labelledby={`${id}-${value}-name`}
                    aria-describedby={`${id}-${value}`}
                  />
                  <span>
                    <span id={`${id}-${value}-name`} className="block font-medium">{label}</span>
                    <span id={`${id}-${value}`} className="block text-xs text-ink-muted">{hint}</span>
                  </span>
                </label>
              ))}
            </div>
            {p.mode === 'legacy' && (
              <Notice title="This property uses the older check-in">
                Arrival day, Next day and Both time each message from the guest’s arrival and word it for that
                moment. Pick one to switch.
              </Notice>
            )}
            {p.mode !== 'legacy' && (
              <label className="block text-sm">
                Usual check-in time
                <input
                  type="time"
                  value={p.arrival}
                  onChange={(e) => e.target.value && p.setArrival(e.target.value)}
                  className="ml-2 rounded border border-line bg-card px-2 py-2"
                />
              </label>
            )}
          </fieldset>
          {showExample && (
            <div className="rounded-lg border border-line bg-card p-3 text-sm">
              <p className="text-ink-muted">Example: a guest arriving Friday, staying {nights} nights</p>
              <ul aria-live="polite" className="my-3 space-y-3">
                {events.length ? (
                  events.map((event) => (
                    <li key={`${event.day}-${event.question}`}>
                      <span className="block font-medium text-ink">{event.day}, {event.time}</span>
                      <span className="block text-ink-muted">{message(event.question)}</span>
                    </li>
                  ))
                ) : (
                  <li className="font-medium">No check-in for this stay</li>
                )}
              </ul>
              <p className="text-xs leading-relaxed text-ink-muted">
                Times are {timeOf(p.timezone, p.deviceZone ?? browserTimezone())}.
                {p.mode !== 'legacy' && <> Nothing is sent between 8 PM and 9 AM.{oneNight}{' '}
                If a booking has its own arrival time, that’s used instead.</>}
              </p>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {p.exampleCollapsed && (
              <button type="button" onClick={() => setShowExample(v => !v)} aria-expanded={showExample}
                className="text-xs font-medium text-brand-700 hover:underline pointer-coarse:min-h-11">
                {showExample ? 'Hide example' : 'Show example'}
              </button>
            )}
            {p.onEditWording ? (
              <button type="button" onClick={p.onEditWording}
                className="text-xs font-medium text-brand-700 hover:underline pointer-coarse:min-h-11">
                Change the wording
              </button>
            ) : (
              <p className="text-xs text-ink-muted">You can change the wording later in Settings → Messages.</p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
