import { useId } from 'react';
import { BOOKING_SITES, toggleSite, type BookingSite } from '../../lib/bookingSites';
import { cn } from '../../lib/utils';

const AIRBNB_NOTE = 'ReviewSail sends no messages to Airbnb guests. Their stays are kept for your records.';
const AIRBNB_ONLY_NOTE = 'ReviewSail sends no messages to Airbnb guests, so it won’t message any of yours. Their stays are kept for your records.';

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
              <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-brand-600" checked={checked}
                onChange={event => onChange(toggleSite(sites, value, event.target.checked))} />
              <span>
                <span className="block font-medium text-ink">{label}</span>
                {hint && <span className="block text-xs text-ink-muted">{hint}</span>}
              </span>
            </label>
          );
        })}
      </div>
      {/* Said here, where the host says they take Airbnb guests, not only at the end of setup. */}
      <div aria-live="polite">
        {sites?.includes('airbnb') && (
          <p role="note" className="rounded-lg border border-line bg-canvas p-3 text-sm text-ink">
            {sites.length === 1 ? AIRBNB_ONLY_NOTE : AIRBNB_NOTE}
          </p>
        )}
      </div>
    </fieldset>
  );
}
