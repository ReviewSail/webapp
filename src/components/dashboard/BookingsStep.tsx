import { cn } from '../../lib/utils';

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
 * The last setup step: how bookings get into ReviewSail. Until a channel
 * manager can be connected, every host adds bookings themself, so the split
 * of work is shown to everyone.
 */
export function BookingsStep({ choice, onChange, checkins, googleReminder, inputClass }: {
  choice: BookingsChoice;
  onChange: (choice: BookingsChoice) => void;
  checkins: boolean;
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
  const part = (id: string, title: string, children: React.ReactNode) => (
    <section aria-labelledby={id} className="rounded-lg bg-canvas p-4 text-sm leading-relaxed text-ink">
      <h3 id={id} className="font-semibold">{title}</h3>
      <div className="mt-2">{children}</div>
    </section>
  );
  return (
    <>
      <fieldset className="space-y-2">
        <legend className="sr-only">How bookings reach ReviewSail</legend>
        {option('self', 'I’ll add bookings myself', 'Upload your reservations list, or type a booking in.')}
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
        <p className="text-sm text-ink-muted">Connecting it is coming soon, and we’ll tell you when yours is ready. Until then, add bookings as shown below.</p>
      </div>}
      <div className="grid gap-3 sm:grid-cols-2">
        {part('bookings-yours', 'Your part', <>
          <p>Add each booking before the guest arrives:</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            <li>upload your reservations list from Booking.com or Airbnb</li>
            <li>or type one in, which takes about 30 seconds</li>
          </ul>
          <p className="mt-2 font-medium">That’s all.</p>
        </>)}
        {part('bookings-ours', 'ReviewSail’s part', <ul className="list-disc space-y-1 pl-5">
          {checkins && <li>Checks in with the guest during the stay</li>}
          <li>Asks how their stay was, after checkout</li>
          <li>{googleReminder ? 'Reminds them once to review you on Google' : 'Reminds guests who haven’t replied, once'}</li>
          <li>Emails you when a guest writes</li>
        </ul>)}
      </div>
      <div className="space-y-2 text-sm leading-relaxed text-ink-muted">
        <p>Each booking needs the guest name, check-out date, and an email or phone. The forwarding email Booking.com and Airbnb give you works.</p>
        <p>Booking.com guests: in your extranet’s messaging settings, approve emails from reviewsail.com and links to app.reviewsail.com, or Booking.com may hold the messages back.</p>
        {checkins && <p>Added after arrival? The guest still gets the after-checkout messages, just not the check-in during the stay.</p>}
        <p className="font-medium text-ink">Easiest habit: add the week’s bookings every Monday.</p>
      </div>
    </>
  );
}
