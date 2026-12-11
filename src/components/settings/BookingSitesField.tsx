import { useId } from 'react';
import { BOOKING_SITES, toggleSite, type BookingSite } from '../../lib/bookingSites';
import { cn } from '../../lib/utils';

/**
 * "Where do your guests book?", asked once in setup and kept in Settings. The
 * answer only decides what the app shows; nothing is sent differently.
 */
export function BookingSitesField({ sites, onChange, className }: {
  sites: BookingSite[] | null;
  onChange: (sites: BookingSite[] | null) => void;
  className?: string;
}) {
  const id = useId();
  return (
    <fieldset className={cn('space-y-2', className)} aria-describedby={`${id}-hint`}>
      <legend className="text-sm font-semibold text-ink">Where do your guests book?</legend>
      <p id={`${id}-hint`} className="text-xs text-ink-muted">Tick all that apply. ReviewSail only shows you what fits.</p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {BOOKING_SITES.map(({ value, label, hint }) => {
          const checked = !!sites?.includes(value);
          return (
            <label key={value} className={cn(
              'flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm pointer-coarse:min-h-11',
              checked ? 'border-brand-700 bg-brand-50' : 'border-line bg-card',
            )}>
              <input type="checkbox" className="mt-0.5" checked={checked}
                onChange={event => onChange(toggleSite(sites, value, event.target.checked))} />
              <span>
                <span className="block font-medium text-ink">{label}</span>
                {hint && <span className="block text-xs text-ink-muted">{hint}</span>}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
