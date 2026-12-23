import { useId, useRef, useState, type ReactNode } from 'react';
import { ExternalLink, Info, X } from 'lucide-react';
import { ChoiceCard } from '../dashboard/ChoiceCard';

/**
 * How an owner gets the link that opens Google's review box. Two routes: one
 * for owners who manage the property's Google profile, one that needs no access
 * (a Place ID, which the review link field turns into the direct link).
 * Button names follow Google's help page (support.google.com/business/answer/16816815).
 */
export const BUSINESS_PROFILE_URL = 'https://business.google.com/reviews';
export const PLACE_ID_FINDER_URL =
  'https://developers.google.com/maps/documentation/javascript/examples/places-placeid-finder';
export const HELP_TITLE = 'How to get this link';

const NewTabLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer"
    className="font-medium text-brand-600 underline underline-offset-2 hover:text-brand-700">
    {/* Inline, so a wrapped name keeps its arrow beside the last word. */}
    {children}<ExternalLink className="ml-1 inline h-3 w-3 align-[-1px]" aria-hidden="true" />
  </a>
);

const Route = ({ title, note, children }: { title: string; note: string; children: ReactNode }) => (
  <div>
    <p className="font-semibold text-ink">{title}</p>
    <p className="mt-0.5 text-ink-muted">{note}</p>
    <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-ink">{children}</ol>
  </div>
);

const ManagedRoute = () => (
  <Route title="I manage the property on Google" note="Use a computer; this doesn’t work on a phone.">
    <li>Open <NewTabLink href={BUSINESS_PROFILE_URL}>Google Business Profile</NewTabLink> and sign in.</li>
    <li>Choose “Read reviews”, then “Get more reviews”.</li>
    <li>Choose “Copy” and paste the link in the box above.</li>
  </Route>
);

const PlaceIdRoute = () => (
  <Route title="I don’t manage it on Google" note="No sign-in needed.">
    <li>Open Google’s <NewTabLink href={PLACE_ID_FINDER_URL}>Place ID Finder</NewTabLink>.</li>
    <li>Type your property’s name in the map’s search box and choose it.</li>
    <li>Copy the code after “Place ID” (it starts with ChIJ) and paste it in the box above.</li>
  </Route>
);

/** The two routes and the check, as Settings shows them. */
const ReviewLinkSteps = () => (
  <>
    {/* Side by side only from lg: below that the sidebar and card padding
        leave each column too narrow to read comfortably (176px on a tablet). */}
    <div className="grid gap-5 lg:grid-cols-2">
      <ManagedRoute />
      <PlaceIdRoute />
    </div>
    <p className="mt-4 border-t border-line pt-3 text-ink-muted">
      Then choose “Preview what guests see”. The right link opens Google’s review box with stars.
    </p>
  </>
);

export type LinkRoute = 'managed' | 'place';

/** Setup's version: one question, then only that answer's steps, ending at the box below. */
export function FindReviewLink({ route, onChoose }: { route: LinkRoute | null; onChoose: (route: LinkRoute) => void }) {
  const open = 'my-1 inline-flex min-h-11 items-center gap-2 rounded-[10px] border border-brand-700 bg-card px-4 text-[15px] font-semibold text-brand-700 hover:bg-brand-50';
  const opener = (href: string, words: string) => <a href={href} target="_blank" rel="noopener noreferrer" className={open}>{words}<ExternalLink className="h-4 w-4" aria-hidden="true" /></a>;
  return (
    <div>
      <fieldset>
        <legend className="mb-1.5 text-sm font-semibold text-ink">Do you manage this property on Google?</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <ChoiceCard group="google-route" title="Yes" hint="I can sign in to its Google profile." checked={route === 'managed'} onChoose={() => onChoose('managed')} />
          <ChoiceCard group="google-route" title="No, or not sure" hint="No Google sign-in needed." checked={route === 'place'} onChoose={() => onChoose('place')} />
        </div>
      </fieldset>
      {route && <ol className="mt-4 list-decimal space-y-2 pl-5 [&>li]:pl-1.5 text-[15px] leading-relaxed text-ink marker:font-semibold">
        {route === 'managed' ? <>
          <li>{opener(BUSINESS_PROFILE_URL, 'Open Google Business Profile')}<span className="block text-ink-muted">Use a computer; this doesn’t work on a phone.</span></li>
          <li>Choose “Read reviews”, “Get more reviews”, then “Copy”.</li>
          <li>Paste the link below.</li>
        </> : <>
          <li>{opener(PLACE_ID_FINDER_URL, 'Open Google’s place finder')}</li>
          <li>Search the map for your property and choose it.</li>
          <li>Copy the code that starts with ChIJ and paste it below. We turn it into your link.</li>
        </>}
      </ol>}
      {route === 'place' && <p className="mt-3 text-sm text-ink-muted">Can’t find it there? It isn’t on Google yet. Choose “Add it later”.</p>}
    </div>
  );
}

/**
 * The field's label with an (i) button. The steps open under the box (the
 * children), because they tell the owner to paste "in the box above".
 */
export function ReviewLinkField({ htmlFor, children }: { htmlFor: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const close = () => { setOpen(false); button.current?.focus(); };

  return (
    <>
      <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <label htmlFor={htmlFor} className="text-xs font-bold text-ink">Google Review Link</label>
        <button ref={button} type="button" onClick={() => setOpen(value => !value)}
          aria-expanded={open} aria-controls={panelId}
          // The app's chip pair (bg-brand-50 + text-brand-700) reads in light and
          // dark. The focus ring hugs the pill rather than floating around it.
          // On touch screens the pill grows to 36px tall with 14px text, so a
          // finger finds it easily; with a mouse it stays a small 24px chip.
          className={`inline-flex items-center gap-1.5 rounded-full border py-1 pl-1.5 pr-2.5 text-xs font-medium leading-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 pointer-coarse:min-h-9 pointer-coarse:pl-2.5 pointer-coarse:pr-3.5 pointer-coarse:text-sm ${
            open ? 'border-brand-600 bg-brand-600 text-white' : 'border-brand-200 bg-brand-50 text-brand-700 hover:bg-brand-100'}`}>
          <Info className="h-3.5 w-3.5" aria-hidden="true" />
          {HELP_TITLE}
        </button>
      </div>
      {children}
      {open && (
        <section id={panelId} aria-label={HELP_TITLE}
          onKeyDown={event => { if (event.key === 'Escape') close(); }}
          className="mt-2 rounded-xl border border-line bg-canvas p-3 text-sm leading-relaxed sm:p-4">
          {/* The close button sits in the heading row, so the text below can use
              the panel's full width on a phone. */}
          <div className="mb-3 flex items-start justify-between gap-2">
            <p className="pt-1.5 font-semibold text-ink">Get the link that opens Google’s review box</p>
            <button type="button" onClick={close} aria-label="Close"
              className="-mr-1.5 -mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-line/50 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <ReviewLinkSteps />
        </section>
      )}
    </>
  );
}
