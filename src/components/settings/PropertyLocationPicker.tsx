import { useEffect, useId, useState } from 'react';
import { browserTimezone } from '../../lib/timezones';
import { COUNTRIES, choiceFor, countryOfZone, differenceFromYou, localTime, zoneChoices, zoneIsIn } from '../../lib/propertyTime';

type Props = {
  /** The property's saved zone. UTC means none has been chosen. */
  timezone: string;
  /** Called with a zone only once the host has said enough to know it. */
  onChange: (zone: string) => void;
  /** True while a country with several clocks is chosen but not which one, so saving can wait. */
  onPendingChange?: (pending: boolean) => void;
  /** The host's own clock; for tests. */
  deviceZone?: string;
  now?: Date;
  labelClassName?: string;
  selectClassName?: string;
  /** Marks whichever question is still unanswered, for a save that was refused. */
  invalid?: boolean;
  /** The refusal's message, read out with the question it is about. */
  errorId?: string;
  /** Says why in plain grey rather than as a warning: in setup nothing is wrong yet. */
  quietPrompt?: boolean;
};

const defaultLabel = 'block text-xs font-bold text-ink mb-1';
const defaultSelect = 'w-full rounded-xl border-line shadow-sm focus:border-brand-500 focus:ring-brand-500 text-sm py-2.5 px-3 border bg-card';

/**
 * Where the property is, asked as a country: most countries keep one clock,
 * so that alone sets the time zone. The few with several get one more
 * question. Nothing is taken from the host's own device, which may be
 * anywhere.
 */
export function PropertyLocationPicker({ timezone, onChange, onPendingChange, deviceZone = browserTimezone(), now = new Date(), labelClassName = defaultLabel, selectClassName = defaultSelect, invalid = false, errorId, quietPrompt = false }: Props) {
  const id = useId();
  const [country, setCountry] = useState(() => countryOfZone(timezone) ?? '');
  // A different property, or a zone saved elsewhere, shows its own country.
  useEffect(() => { setCountry(current => current && zoneIsIn(timezone, current) ? current : countryOfZone(timezone) ?? ''); }, [timezone]);

  const choices = country ? zoneChoices(country, now) : [];
  const chosen = country ? choiceFor(timezone, country, now) : null;
  const pickCountry = (code: string) => {
    setCountry(code);
    const options = code ? zoneChoices(code, now) : [];
    if (options.length === 1 && !choiceFor(timezone, code, now)) onChange(options[0].zone);
  };

  const pending = !!country && !chosen;
  useEffect(() => { onPendingChange?.(pending); }, [pending, onPendingChange]);

  const difference = chosen ? differenceFromYou(timezone, deviceZone, now) : null;
  const why = 'So messages arrive at a sensible local time.';
  const there = `It’s ${localTime(timezone, now)} there${difference ? `, ${difference}` : ''}.`;
  const status = chosen
    ? (quietPrompt ? `${why} ${there}` : there)
    : quietPrompt && !country ? why
    : country ? 'Choose the time zone the property is in.'
    : 'Choose the country, so messages go out on the property’s local time.';

  const describedBy = [`${id}-status`, invalid ? errorId : null].filter(Boolean).join(' ');
  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={`${id}-country`} className={labelClassName}>Country</label>
        <select id={`${id}-country`} value={country} onChange={event => pickCountry(event.target.value)}
          aria-invalid={invalid && !country ? true : undefined}
          aria-describedby={invalid && !country ? describedBy : `${id}-status`} className={selectClassName}>
          <option value="" disabled>Choose a country</option>
          {COUNTRIES.map(each => <option key={each.code} value={each.code}>{each.name}</option>)}
        </select>
      </div>
      {choices.length > 1 && (
        <div>
          <label htmlFor={`${id}-zone`} className={labelClassName}>Time zone</label>
          <select id={`${id}-zone`} value={chosen ?? ''} onChange={event => event.target.value && onChange(event.target.value)}
            aria-invalid={invalid && pending ? true : undefined}
            aria-describedby={invalid && pending ? describedBy : `${id}-status`} className={selectClassName}>
            <option value="" disabled>Choose the time zone</option>
            {choices.map(choice => (
              <option key={choice.zone} value={choice.zone}>{choice.label} · {localTime(choice.zone, now)} now</option>
            ))}
          </select>
        </div>
      )}
      <p id={`${id}-status`} aria-live="polite" className={quietPrompt ? 'text-sm text-ink-muted' : chosen ? 'text-xs text-ink-muted' : 'text-xs font-medium text-caution'}>{status}</p>
    </div>
  );
}
