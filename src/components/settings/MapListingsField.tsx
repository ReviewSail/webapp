import { useEffect, useRef } from 'react';
import { ExternalLink } from 'lucide-react';
import { Link } from 'react-router-dom';
import { mapServices, type PlaceKind } from '../../lib/mapListings';
import { ChoiceCard } from '../dashboard/ChoiceCard';
import { buttonClass } from '../ui/Button';

/**
 * One question, then only the maps that take that kind of place. Saved with the
 * other settings.
 */
export function MapListingsField({ kind, onKindChange, done, onDoneChange, timezone }: {
  kind: PlaceKind | null; onKindChange: (kind: PlaceKind) => void;
  done: boolean; onDoneChange: (done: boolean) => void;
  timezone: string;
}) {
  return (
    <>
      <fieldset>
        <legend className="mb-2 text-sm font-semibold text-ink">What kind of place is it?</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <ChoiceCard group="place-kind" title="A home guests rent" hint="A house, cabin or apartment."
            checked={kind === 'home'} onChoose={() => onKindChange('home')} />
          <ChoiceCard group="place-kind" title="A guesthouse or hotel" hint="Someone is there to welcome guests."
            checked={kind === 'lodging'} onChoose={() => onKindChange('lodging')} />
        </div>
      </fieldset>
      <div aria-live="polite" className="empty:!mt-0">
        {kind === 'home' && <>
          <p className="mb-4 text-[15px] leading-relaxed text-ink">Google doesn’t accept vacation homes, and Apple doesn’t accept places at a home address. OpenStreetMap does, if you’d like to be on it.</p>
          <Services kind={kind} timezone={timezone} />
          <p className="mt-4 text-sm text-ink-muted">Anyone can then see your address. Volunteers add your place, so it can take a while.</p>
          <p className="mb-4 mt-5 text-[15px] leading-relaxed text-ink">Good reviews on your booking sites will help you more. If your place is already on Google, add its review link above.</p>
          <Link to="/reply" className={buttonClass({ variant: 'secondary' })}>Write replies to your reviews</Link>
        </>}
        {kind === 'lodging' && <>
          <Services kind={kind} timezone={timezone} />
          <p className="mt-4 text-sm text-ink-muted">Search for your place first, in case it’s already there. It can take a few days before it shows.</p>
          <label className="mt-4 flex cursor-pointer items-start gap-3 text-sm pointer-coarse:min-h-11">
            <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-brand-600" checked={done} onChange={event => onDoneChange(event.target.checked)} />
            <span><span className="block font-medium text-ink">My place is listed</span> <span className="block text-ink-muted">Stops the reminder on your Overview.</span></span>
          </label>
        </>}
      </div>
    </>
  );
}

function Services({ kind, timezone }: { kind: PlaceKind; timezone: string }) {
  return (
    <ul className="divide-y divide-line border-y border-line">{mapServices(kind, timezone).map(({ name, why, action, href }) => (
      <li key={name} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4">
        <div className="min-w-0 flex-1 basis-56">
          <p className="text-base font-semibold text-ink">{name}</p>
          <p className="mt-0.5 text-sm text-ink-muted">{why}</p>
        </div>
        <a href={href} target="_blank" rel="noopener noreferrer" className={buttonClass({ variant: 'secondary', className: 'max-sm:w-full sm:w-60' })}>
          {action}<ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
        </a>
      </li>
    ))}</ul>
  );
}

/** Brings its settings group into view when the Overview's reminder links to it. */
export function useScrollHere<T extends HTMLElement>(wanted: boolean) {
  const here = useRef<T>(null);
  useEffect(() => { if (wanted) here.current?.scrollIntoView({ block: 'start' }); }, [wanted]);
  return here;
}
