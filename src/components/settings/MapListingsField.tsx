import { useEffect, useId, useRef } from 'react';
import { ExternalLink } from 'lucide-react';
import { GOOGLE_MAPS_ADD, MAPQUEST_URL, MORE_MAPS, googleMapsSearch, offersMapQuest } from '../../lib/mapListings';
import { buttonClass } from '../ui/Button';

const TEXT_LINK = 'font-medium text-brand-700 underline underline-offset-2';

/**
 * Google Maps leads, and the other free maps follow as a way to reach more
 * guests. The tick is saved with the other settings.
 */
export function MapListingsField({ onGoogle, done, onDoneChange, timezone, name }: {
  /** The host has given a Google link, so the place is on Google Maps. */
  onGoogle: boolean;
  done: boolean; onDoneChange: (done: boolean) => void;
  timezone: string;
  /** The property's name, shown on the pin and looked up on Google Maps. */
  name: string;
}) {
  const moreId = useId();
  return (
    <>
      <div className="flex flex-wrap-reverse overflow-hidden rounded-2xl border border-line bg-canvas">
        <div className="min-w-0 flex-1 basis-72 p-4 sm:p-6">
          <h4 className="text-xl font-semibold tracking-tight text-ink">{onGoogle ? 'You’re on Google Maps' : 'Start with Google Maps'}</h4>
          <p className="mt-1.5 text-[15px] leading-relaxed text-ink">{onGoogle
            ? 'Guests can find you, get directions and leave reviews there.'
            : 'Guests find places, get directions and leave reviews there. Yours may be on it already.'}</p>
          <NewTab href={googleMapsSearch(name)} className={buttonClass({ variant: onGoogle ? 'secondary' : 'primary', size: 'lg', className: 'mt-5 max-sm:w-full max-sm:px-2 max-[350px]:text-sm' })}>
            {onGoogle ? 'See it on Google Maps' : 'Look up your place'}
          </NewTab>
          {!onGoogle && <div className="mt-4 space-y-2 text-sm leading-relaxed text-ink-muted">
            <p><strong className="font-semibold text-ink">If it’s there:</strong> add its review link under “Your property” above.</p>
            <p><strong className="font-semibold text-ink">If it’s not there:</strong> you can <a href={GOOGLE_MAPS_ADD} target="_blank" rel="noopener noreferrer" className={TEXT_LINK}>add a guesthouse or hotel</a> for free. Google doesn’t add homes rented out on their own.</p>
          </div>}
        </div>
        <MapPicture place={name} />
      </div>
      <section aria-labelledby={moreId} className="!mt-7">
        <h4 id={moreId} className="text-lg font-semibold tracking-tight text-ink">Then reach more guests</h4>
        <p className="mt-1 text-[15px] leading-relaxed text-ink-muted">Not every guest uses Google Maps. Add your place to these maps as well, so the others find you too. They’re free, and you only do it once.</p>
        <ul className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-3">
          {MORE_MAPS.map(({ name: map, why, takes, action, href }) => (
            <li key={map} className="flex flex-col rounded-xl border border-line p-4">
              <p className="text-base font-semibold text-ink">{map}</p>
              <p className="mt-1 text-sm leading-relaxed text-ink-muted">{why}</p>
              <p className="mb-4 mt-2 text-sm font-medium leading-relaxed text-ink">{takes}</p>
              <NewTab href={href} className={buttonClass({ variant: 'secondary', block: true, className: 'mt-auto' })}>{action}</NewTab>
            </li>
          ))}
        </ul>
        {offersMapQuest(timezone) && <p className="mt-3 text-sm leading-relaxed text-ink-muted">
          In the US you can also claim your place on <a href={MAPQUEST_URL} target="_blank" rel="noopener noreferrer" className={TEXT_LINK}>MapQuest</a>. It costs about $150 a year, so do the free ones first.
        </p>}
      </section>
      <label className="!mt-6 flex cursor-pointer items-start gap-3 text-sm pointer-coarse:min-h-11">
        <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-brand-600" checked={done} onChange={event => onDoneChange(event.target.checked)} />
        <span><span className="block font-medium text-ink">I’m done with maps</span> <span className="block text-ink-muted">Stops the reminder on your Overview.</span></span>
      </label>
    </>
  );
}

const NewTab = ({ href, className, children }: { href: string; className: string; children: string }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
    {children}<ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
  </a>
);

/** A drawn map, nobody's in particular, with the property on it. */
function MapPicture({ place }: { place: string }) {
  return (
    <div className="relative min-h-40 min-w-0 flex-1 basis-52 overflow-hidden" aria-hidden="true">
      <svg viewBox="0 0 240 260" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full">
        <rect width="240" height="260" className="fill-[#eef0ec] dark:fill-[#22304a]" />
        <path d="M-10 -10H112C104 22 78 34 60 52 40 72 26 92-10 96Z" className="fill-[#a9d3f0] dark:fill-[#163a63]" />
        <path d="M158 168c22-14 52-10 92-22v124H150c-12-34-10-88 8-102Z" className="fill-[#cfe6c6] dark:fill-[#24473f]" />
        <g fill="none" strokeLinecap="round" className="stroke-white dark:stroke-[#3a4b68]">
          <path d="M-10 214C50 196 84 176 120 138S196 58 250 44" strokeWidth="11" />
          <path d="M120 138C112 180 108 220 112 270" strokeWidth="7" />
          <path d="M-10 134C34 132 60 122 88 164M150 104 124 40 138-10M186 74l26 62 38 12M30 206l18 64" strokeWidth="5" />
        </g>
      </svg>
      {/* Its own size, however wide the map gets. */}
      <div className="absolute inset-0 flex flex-col items-center justify-center px-4">
        <svg width="42" height="66" viewBox="0 0 42 66" className="shrink-0">
          <ellipse cx="21" cy="61" rx="11" ry="4" fill="#001b45" opacity=".22" />
          <path d="M21 60C17 46 2 38 2 21a19 19 0 0 1 38 0c0 17-15 25-19 39Z" fill="#d33a2c" />
          <circle cx="21" cy="21" r="7" fill="#fff" />
        </svg>
        {place && <span className="max-w-full truncate rounded-lg bg-card px-2.5 py-1 text-[13px] font-semibold text-ink shadow-md">{place}</span>}
      </div>
    </div>
  );
}

/** Brings its settings group into view when the Overview's reminder links to it. */
export function useScrollHere<T extends HTMLElement>(wanted: boolean) {
  const here = useRef<T>(null);
  useEffect(() => { if (wanted) here.current?.scrollIntoView({ block: 'start' }); }, [wanted]);
  return here;
}
