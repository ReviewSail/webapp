import { ChoiceCard } from './ChoiceCard';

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

/** The last setup question: how bookings get into ReviewSail. */
export function BookingsStep({ choice, onChange, labelClass, inputClass }: {
  choice: BookingsChoice;
  onChange: (choice: BookingsChoice) => void;
  labelClass: string;
  inputClass: string;
}) {
  const card = (route: BookingsChoice['route'], title: string, hint: string) => (
    <ChoiceCard group="bookings-route" title={title} hint={hint} checked={choice.route === route} onChoose={() => onChange({ ...choice, route })} />
  );
  return (
    <>
      <fieldset className="grid gap-3">
        <legend className="sr-only">How bookings reach ReviewSail</legend>
        {card('self', 'I’ll add them myself', 'Upload your reservations list, type one in, or send guests your link.')}
        {card('manager', 'I use a channel manager', 'Smoobu, Beds24, Hostaway and others. Not connected yet. Add bookings yourself for now.')}
      </fieldset>
      {choice.route === 'manager' && <div className="space-y-3">
        <div>
          <label htmlFor="channel-manager" className={labelClass}>Which one?</label>
          <select id="channel-manager" value={choice.manager} onChange={event => onChange({ ...choice, manager: event.target.value })} className={inputClass}>
            <option value="">Choose…</option>
            {CHANNEL_MANAGERS.map(name => <option key={name} value={name}>{name}</option>)}
            <option value="other">Another one</option>
          </select>
        </div>
        {choice.manager === 'other' && <div>
          <label htmlFor="channel-manager-name" className={labelClass}>Its name</label>
          <input id="channel-manager-name" maxLength={60} value={choice.otherName} onChange={event => onChange({ ...choice, otherName: event.target.value })} className={inputClass} />
        </div>}
        <p className="text-sm text-ink-muted">This helps us decide which one to connect first.</p>
      </div>}
    </>
  );
}
