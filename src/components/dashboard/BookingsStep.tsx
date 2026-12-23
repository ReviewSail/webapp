import { cn } from '../../lib/utils';
import { AIRBNB_KEPT } from '../../lib/airbnb';

/** Listed by how often small hosts use them. Nothing connects to any of them yet. */
export const CHANNEL_MANAGERS = ['Smoobu', 'Beds24', 'Hostaway', 'Lodgify', 'Guesty'];

export type BookingsChoice = { route: 'self' | 'manager'; manager: string; otherName: string };

export const initialBookingsChoice = (saved?: string | null): BookingsChoice => {
  const name = saved?.trim() ?? '';
  if (!name) return { route: 'self', manager: '', otherName: '' };
  return CHANNEL_MANAGERS.includes(name)
    ? { route: 'manager', manager: name, otherName: '' }
    : { route: 'manager', manager: 'other', otherName: name };
};

/** What gets saved: the channel manager's name, or null for a host who adds bookings themself. */
export const chosenChannelManager = ({ route, manager, otherName }: BookingsChoice): string | null => {
  if (route !== 'manager') return null;
  return (manager === 'other' ? otherName.trim() : manager) || null;
};

/**
 * The last setup step: how bookings get into ReviewSail, and what each guest
 * then gets. The finer points live where they matter: what a booking needs on
 * the add-booking screens, the Booking.com step in Getting started.
 */
export function BookingsStep({ choice, onChange, checkin, googleReminder, inputClass, takesAirbnb = true, airbnbOnly = false, problemAlerts }: {
  choice: BookingsChoice;
  /** Whether the host takes Airbnb guests (lib/bookingSites); unanswered counts as yes. */
  takesAirbnb?: boolean;
  /** Every guest books on Airbnb, so none of them is messaged. */
  airbnbOnly?: boolean;
  /** Whether this host gets an email about problems and 1–3 stars; nothing else is emailed. */
  problemAlerts: boolean;
  onChange: (choice: BookingsChoice) => void;
  /** What the guest gets during the stay, as checkinSummary words it; null when check-ins are off. */
  checkin: string | null;
  googleReminder: boolean;
  inputClass: string;
}) {
  const option = (route: BookingsChoice['route'], label: string, hint: string) => (
    <label className={cn('flex cursor-pointer gap-3 rounded-lg border p-3 text-sm', choice.route === route ? 'border-brand-700 bg-brand-50' : 'border-line')}>
      <input type="radio" name="bookings-route" className="mt-0.5" checked={choice.route === route}
        aria-label={label} aria-describedby={`bookings-${route}-hint`} onChange={() => onChange({ ...choice, route })} />
      <span><span className="block font-medium text-ink" aria-hidden="true">{label}</span><span id={`bookings-${route}-hint`} className="text-ink-muted">{hint}</span></span>
    </label>
  );
  const timeline = [
    ...(checkin ? [['During the stay', checkin]] : []),
    ['After checkout', '“How was your stay?”'],
    googleReminder ? ['Next morning', 'One Google review reminder'] : ['3 days later', 'One reminder, if they haven’t replied'],
    ['When they write', 'You see it in Guest feedback'],
    ...(problemAlerts ? [['If it’s a problem', 'You get an email too']] : []),
  ];
  return (
    <>
      <fieldset className="space-y-2">
        <legend className="sr-only">How bookings reach ReviewSail</legend>
        {option('self', 'I’ll add them myself', 'Upload your reservations list, type one in, or send guests your link.')}
        {option('manager', 'I use a channel manager', 'Smoobu, Beds24, Hostaway and others.')}
      </fieldset>
      {choice.route === 'manager' && <div className="space-y-3">
        <div className="space-y-1.5">
          <label htmlFor="channel-manager" className="block text-sm font-medium text-ink">Which one?</label>
          <select id="channel-manager" value={choice.manager} onChange={event => onChange({ ...choice, manager: event.target.value })} className={inputClass}>
            <option value="">Choose…</option>
            {CHANNEL_MANAGERS.map(name => <option key={name} value={name}>{name}</option>)}
            <option value="other">Another one</option>
          </select>
        </div>
        {choice.manager === 'other' && <div className="space-y-1.5">
          <label htmlFor="channel-manager-name" className="block text-sm font-medium text-ink">Its name</label>
          <input id="channel-manager-name" maxLength={60} value={choice.otherName} onChange={event => onChange({ ...choice, otherName: event.target.value })} className={inputClass} />
        </div>}
        <p className="text-sm text-ink-muted">Connecting it is coming soon, and we’ll tell you when yours is ready. Until then, add bookings yourself.</p>
      </div>}
      {airbnbOnly ? <p className="rounded-lg bg-canvas p-4 text-sm leading-relaxed text-ink">ReviewSail sends no messages to Airbnb guests, so none of yours get one. The help code you print for the property still works for them.</p>
      : <section aria-labelledby="bookings-guest-gets" className="rounded-lg bg-canvas p-4 text-sm">
        <h3 id="bookings-guest-gets" className="font-semibold text-ink">What each guest gets</h3>
        <dl className="mt-3 grid grid-cols-[8.5rem_1fr] gap-x-4 gap-y-2">
          {timeline.map(([when, what]) => <div key={when} className="contents">
            <dt className="text-ink-muted">{when}</dt><dd className="text-ink">{what}</dd>
          </div>)}
        </dl>
        {takesAirbnb && <p className="mt-3 text-xs text-ink-muted">{AIRBNB_KEPT}</p>}
      </section>}
    </>
  );
}
