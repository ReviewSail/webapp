import { CheckinSettings, checkinSummary, type ScheduleMode } from '../settings/CheckinSettings';
import PropertyQrCard from '../import/PropertyQrCard';
import { PropertyPhotoField } from '../settings/PropertyPhotoField';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, ExternalLink, Mail } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useReviewSail, type Location } from '../../context/ReviewSailContext';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../integrations/supabase/client';
import { isAdmin } from '../../lib/roles';
import { assessGoogleReviewUrl } from '../../lib/googleReviewUrl';
import { propertyNameProblem } from '../../lib/hostWording';
import { ReviewLinkSteps } from '../settings/ReviewLinkHelp';
import { PropertyLocationPicker } from '../settings/PropertyLocationPicker';
import { countryOfZone } from '../../lib/propertyTime';
import { leaveForCheckout } from '../../lib/redirect';
import { Button } from '../ui/Button';
import { Notice } from '../ui/Notice';
import { cn } from '../../lib/utils';
import { BookingsStep, chosenChannelManager, initialBookingsChoice } from './BookingsStep';
import { BookingSitesField } from '../settings/BookingSitesField';
import { takesSite, type BookingSite } from '../../lib/bookingSites';
import { startPlanLabel } from '../../lib/plan';

const STEPS = ['Property', 'Guest links', 'Check-ins', 'Try it', 'Bookings'];
const progressKey = (id: string) => `reviewsail:setup:v1:${id}`;

function initialStep(location: Location): number {
  const hasProperty = !!location.name.trim() && location.name !== 'Main Location';
  const link = assessGoogleReviewUrl(location.googlePlaceUrl);
  const hasLink = link.kind !== 'empty' && link.kind !== 'invalid';
  const inferred = !hasProperty ? 1 : hasLink ? 3 : 2;
  try {
    const saved = Number(localStorage.getItem(progressKey(location.id)));
    return Number.isInteger(saved) && saved >= 1 && saved <= STEPS.length ? (hasProperty ? saved : 1) : inferred;
  } catch { return inferred; }
}

export function OnboardingWizard() {
  const { locations, activeLocationId } = useReviewSail();
  const { role } = useAuth();
  const navigate = useNavigate();
  const selectedLocation = useRef(activeLocationId);
  selectedLocation.current = activeLocationId;
  const location = locations.find(item => item.id === activeLocationId);
  if (!location || location.onboardingComplete) return null;
  if (!isAdmin(role)) return <Notice tone="info" title="Your property is being set up">An administrator needs to finish setting up {location.name}. You can still review existing guest feedback.</Notice>;
  // A new property gets a new form instance; values and pending saves cannot
  // carry across to the property selected in the header.
  return <PropertySetup key={location.id} location={location} onAddGuests={() => {
    if (selectedLocation.current === location.id) navigate('/import');
  }} />;
}

function PropertySetup({ location, onAddGuests }: { location: Location; onAddGuests: () => void }) {
  const { locations, updateLocationSettings, completeOnboarding, sendTestReviewRequest, subscriptionStatus, subscribe } = useReviewSail();
  const paid = subscriptionStatus === 'active' || subscriptionStatus === 'trialing';
  const { session, accountId } = useAuth();
  const ownEmail = session?.user?.email ?? '';
  // Problem alerts are off until a host turns them on, and new hosts never
  // found the switch. A new host's first setup turns them on, with a box they
  // can untick. A host adding another property already chose, in Settings.
  const offerAlerts = locations.length === 1 && !!accountId && !!ownEmail;
  const [alerts, setAlerts] = useState(true);
  const [testSent, setTestSent] = useState(false);
  const [step, setStep] = useState(() => initialStep(location));
  const [name, setName] = useState(location.name === 'Main Location' ? '' : location.name);
  // Where the property is, never the host's device: a new property starts on UTC, which means "not chosen".
  const [timezone, setTimezone] = useState(location.timezone || 'UTC');
  const [zonePending, setZonePending] = useState(false);
  const [googleUrl, setGoogleUrl] = useState(location.googlePlaceUrl || '');
  const [arrival,setArrival]=useState(location.usualArrival || '16:00');
  const [mode, setMode] = useState<ScheduleMode>(location.checkinSchedule ?? 'legacy');
  const [enabled, setEnabled] = useState(location.midstayEnabled ?? true);
  // Most hosts want replies at the address they signed up with.
  const [contact,setContact]=useState(location.recoveryEmail || ownEmail);
  const [bookings, setBookings] = useState(() => initialBookingsChoice(location.channelManager));
  // Asked first, so the steps after it show only what fits the host's guests.
  const [sites, setSites] = useState<BookingSite[] | null>(location.bookingSites ?? null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // Which field a refused save is about: its message sits beside it, and the cursor goes there.
  const [errorField, setErrorField] = useState<'name' | 'country' | 'google' | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const googleInput = useRef<HTMLInputElement>(null);
  const placePicker = useRef<HTMLDivElement>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const previousStep = useRef(step);
  useEffect(() => {
    if (previousStep.current !== step) heading.current?.focus();
    previousStep.current = step;
  }, [step]);
  const assessment = assessGoogleReviewUrl(googleUrl);
  const moveTo = (next: number) => {
    if (!mounted.current) return;
    setError('');
    setErrorField(null);
    setStep(next);
    try { localStorage.setItem(progressKey(location.id), String(next)); } catch { /* Saved property fields still allow resuming. */ }
  };
  const refuse = (field: 'name' | 'country' | 'google', message: string) => {
    setError(message);
    setErrorField(field);
    if (field === 'name') nameInput.current?.focus();
    else if (field === 'google') googleInput.current?.focus();
    else {
      // The time zone question, when the country is chosen but has several clocks.
      const [country, zone] = Array.from(placePicker.current?.querySelectorAll('select') ?? []);
      (zonePending && zone ? zone : country)?.focus();
    }
  };
  // Typing into the field a message is about answers it.
  const answered = (field: 'name' | 'country' | 'google') => {
    if (errorField !== field) return;
    setError('');
    setErrorField(null);
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    if (step === 1 && !name.trim()) { refuse('name', 'Enter the property name your guests will recognise.'); return; }
    const nameProblem = step === 1 ? propertyNameProblem(name) : null;
    if (nameProblem) { refuse('name', nameProblem); return; }
    if (step === 1 && zonePending) { refuse('country', 'Choose the time zone the property is in.'); return; }
    if (step === 1 && !countryOfZone(timezone)) { refuse('country', 'Choose the country the property is in.'); return; }
    if (step === 2 && assessment.kind === 'invalid') { refuse('google', 'Enter a valid Google review link or Place ID.'); return; }
    setSaving(true);
    setError('');
    setErrorField(null);
    try {
      if (step === 1) {
        // Arrival time is asked with the check-ins, on step 3.
        await updateLocationSettings(location.id, { name: name.trim(), timezone, recoveryEmail:contact.trim(), bookingSites: sites });
        if (offerAlerts) await saveAlerts();
        moveTo(2);
      } else if (step === 2) {
        if (googleUrl.trim()) await updateLocationSettings(location.id, { googlePlaceUrl: assessment.normalized });
        moveTo(3);
      } else if (step === 3) {
        await saveCheckins();
        moveTo(4);
      }
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : 'We couldn’t save your changes. Please try again.');
    } finally { if (mounted.current) setSaving(false); }
  };
  // The same call as Settings > Emails to you, and the same check of its answer.
  const saveAlerts = async () => {
    const { data, error } = await supabase.rpc('set_owner_alert_preference_v1', { p_enabled: alerts, p_account_id: accountId });
    if (error || data?.enabled !== alerts || data?.accountId !== accountId) {
      throw new Error(alerts
        ? 'We couldn’t turn on problem alerts. Try again, or untick the box and turn them on later in Settings.'
        : 'We couldn’t save your problem alerts choice. Please try again.');
    }
  };
  const saveCheckins = async () => {
    const checkinSchedule = mode === 'legacy' ? null : mode;
    if (checkinSchedule !== (location.checkinSchedule ?? null) || enabled !== (location.midstayEnabled ?? true)
      || arrival !== (location.usualArrival || '16:00')) {
      await updateLocationSettings(location.id, { checkinSchedule, midstayEnabled: enabled, usualArrival: arrival });
    }
  };
  // The real first message, to the signed-in person's own email. It works
  // before a plan; the sender and the database allow a few a day.
  const sendTest = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const result = await sendTestReviewRequest();
      if (!mounted.current) return;
      if (result.success) setTestSent(true);
      else setError(result.error || 'We couldn’t send the test. Try again in a minute.');
    } finally { if (mounted.current) setSaving(false); }
  };
  const wrapUp = async () => {
    // Check-ins were saved when leaving step 3.
    const channelManager = chosenChannelManager(bookings);
    if (channelManager !== (location.channelManager ?? null)) await updateLocationSettings(location.id, { channelManager });
    await completeOnboarding(location.id);
    try { localStorage.removeItem(progressKey(location.id)); } catch { /* Nonessential progress storage. */ }
  };
  const finish = async (addGuests: boolean) => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await wrapUp();
      if (addGuests) onAddGuests();
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : 'Setup couldn’t be completed. Please try again.');
    } finally { if (mounted.current) setSaving(false); }
  };
  // Checkout opens first: if it can't, the host stays here and can try again.
  const startPlan = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const result = await subscribe();
      if (!result.success || !result.url) throw new Error(result.error || 'Couldn’t start checkout. Please try again.');
      await wrapUp();
      leaveForCheckout(result.url);
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : 'Couldn’t start checkout. Please try again.');
    } finally { if (mounted.current) setSaving(false); }
  };
  const inputClass = 'w-full rounded-lg border border-line bg-canvas px-3 py-2.5 text-base sm:text-sm text-ink placeholder:text-ink-faint aria-[invalid=true]:border-critical';
  const labels = [
    ['Make it feel like you', 'Use the property name your guests will recognise.'],
    ['Your guest links', 'A button for guests to review you on Google, and a code to print for your property. You can add the Google link later.'],
    ['Check in with guests during their stay', 'A short message while they’re there catches problems early.'],
    ['See what your guests get', 'Get the message yourself and tap through it, like a guest would.'],
    ['How will you add bookings?', 'Add each booking before the guest arrives. ReviewSail does the rest.'],
  ];
  const hasGoogleLink = !['empty', 'invalid'].includes(assessment.kind);
  const errorNote = error ? <p id="setup-error" role="alert" className="rounded-lg bg-critical-soft p-3 text-sm text-critical">{error}</p> : null;
  return (
    <section className="max-w-[660px] overflow-hidden rounded-xl border border-line bg-card" aria-label="Property setup">
      {/* One line and a bar rather than five labels, which read as tabs. */}
      <div className="border-b border-line px-5 py-4 sm:px-6">
        <p className="text-sm font-medium text-ink-muted">Step {step} of {STEPS.length} · {STEPS[step - 1]}</p>
        <div role="progressbar" aria-label="Setup progress" aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={step}
          className="mt-2 h-1.5 overflow-hidden rounded-full bg-line">
          <div className="h-full rounded-full bg-brand-700 transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${(step / STEPS.length) * 100}%` }} />
        </div>
      </div>
      <form onSubmit={save} className="p-5 sm:p-6" aria-busy={saving}>
        <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold tracking-tight text-ink">{labels[step - 1][0]}</h2>
        <p className="mt-1 text-sm text-ink-muted">{labels[step - 1][1]}</p>
        <fieldset disabled={saving} className="mt-5 min-w-0 space-y-5">
          {step === 1 && <>
            <div className="space-y-1.5">
              <label htmlFor="onboarding-name" className="block text-sm font-medium text-ink">Property name</label>
              <input ref={nameInput} id="onboarding-name" value={name} onChange={event => { setName(event.target.value); answered('name'); }} placeholder="The Harbour Inn" autoComplete="organization" aria-invalid={errorField === 'name' || undefined} aria-describedby={errorField === 'name' ? 'setup-error' : undefined} className={inputClass} />
              {errorField === 'name' && errorNote}
            </div>
            {/* A pick in either select answers the message; changes bubble up to here. */}
            <div ref={placePicker} className="space-y-1.5" onChange={() => answered('country')}>
              <PropertyLocationPicker timezone={timezone} onChange={setTimezone} onPendingChange={setZonePending}
                invalid={errorField === 'country'} errorId="setup-error" quietPrompt
                labelClassName="block text-sm font-medium text-ink mb-1.5" selectClassName={inputClass} />
              {errorField === 'country' && errorNote}
            </div>
            <BookingSitesField sites={sites} onChange={setSites} />
            <PropertyPhotoField property={{ id: location.id, name: name.trim() || 'Your property', photoUrl: location.photoUrl }} />
            {/* Shown to guests on the help page and used as the reply address on their emails. */}
            <div className="space-y-1.5">
              <label htmlFor="onboarding-contact" className="block text-sm font-medium text-ink">Your contact email</label>
              <input id="onboarding-contact" required type="email" autoComplete="email" className={inputClass} value={contact}
                onChange={e => setContact(e.target.value)} aria-describedby="onboarding-contact-note" />
              <p id="onboarding-contact-note" className="text-xs text-ink-muted">Guests see this address when they need to reach you, and replies to your messages come here.</p>
            </div>
            {offerAlerts && <div className="flex items-start gap-3">
              <input id="onboarding-alerts" type="checkbox" checked={alerts} onChange={e => setAlerts(e.target.checked)}
                aria-describedby="onboarding-alerts-note" className="mt-0.5 h-5 w-5 shrink-0 accent-brand-600" />
              <div>
                <label htmlFor="onboarding-alerts" className="text-sm font-medium text-ink">Email me when a guest reports a problem or leaves 1–3 stars</label>
                <p id="onboarding-alerts-note" className="mt-0.5 text-sm text-ink-muted">Sent to {ownEmail}, your sign-in email. You can turn this off in Settings, under Emails to you.</p>
              </div>
            </div>}
          </>}
          {step === 2 && <>
            <div className="space-y-1.5"><label htmlFor="onboarding-google" className="block text-sm font-medium text-ink">Google review link (optional)</label><input ref={googleInput} id="onboarding-google" value={googleUrl} onChange={event => { setGoogleUrl(event.target.value); answered('google'); }} placeholder="https://g.page/r/…/review" className={inputClass} aria-invalid={assessment.kind === 'invalid' || errorField === 'google' || undefined} aria-describedby={errorField === 'google' ? 'setup-error' : undefined} />{errorField === 'google' && errorNote}</div>
            {googleUrl.trim() && assessment.message && <p className={cn('text-sm', assessment.opensReviewComposer ? 'text-positive' : assessment.kind === 'invalid' ? 'text-critical' : 'text-ink-muted')}>{assessment.message}</p>}
            {assessment.normalized && !['empty', 'invalid'].includes(assessment.kind) && <a href={assessment.normalized} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline pointer-coarse:min-h-11">Preview what guests see <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /></a>}
            <details className="text-sm text-ink-muted"><summary className="cursor-pointer font-medium text-ink pointer-coarse:py-3">How to get this link</summary><div className="mt-3 rounded-xl border border-line bg-canvas p-4 leading-relaxed"><ReviewLinkSteps /></div></details>
            <PropertyQrCard locationId={location.id} locationName={name} publicHelpSlug={location.publicHelpSlug}
              takesAirbnb={takesSite(sites, 'airbnb')} />
          </>}
          {step === 3 && <CheckinSettings enabled={enabled} setEnabled={setEnabled} mode={mode} setMode={setMode}
            arrival={arrival} setArrival={setArrival} timezone={timezone} legacyDay={location.midstayDay ?? 2}
            legacyHour={location.preferredSendHour ?? 10}
            locationName={name} checkinWording={location.checkinText} />}
          {step === 4 && (testSent
            ? <p aria-live="polite" className="rounded-lg bg-canvas p-4 text-sm leading-relaxed text-ink"><span className="font-medium">Sent. Check your inbox.</span> It can take a minute to arrive at {ownEmail}. Open it on your phone and tap through it.</p>
            : <p className="rounded-lg bg-canvas p-4 text-sm leading-relaxed text-ink-muted">We’ll email the exact message your guests get to <span className="font-medium text-ink">{ownEmail}</span>. Nothing goes to any guest.</p>)}
          {step === 5 && <BookingsStep choice={bookings} onChange={setBookings} takesAirbnb={takesSite(sites, 'airbnb')} checkin={enabled ? checkinSummary(mode, arrival, timezone) : null} googleReminder={hasGoogleLink} inputClass={inputClass} />}
          {step === 5 && !paid && <p className="text-sm text-ink">{subscriptionStatus === 'canceled' ? 'Nothing goes to guests until you restart your plan.' : 'Nothing goes to guests until your free trial starts. No card needed.'} You can add bookings first.</p>}
          {step === 4 && saving && !testSent && <p aria-live="polite" className="text-sm text-ink-muted">Sending now. It can take up to 10 seconds.</p>}
          {!errorField && errorNote}
          <div role="group" aria-label={step === 5 ? 'Finish setup' : 'Next step'} className="flex flex-wrap items-center gap-3 pt-1">
            {step < 4 ? <Button type="submit" size="lg" loading={saving} icon={ArrowRight}>Save and continue</Button>
              : step === 5 ? (paid
                ? <Button type="button" size="lg" onClick={() => finish(true)} loading={saving} icon={ArrowRight}>Add my first booking</Button>
                : <><Button type="button" size="lg" onClick={startPlan} loading={saving} icon={ArrowRight}>{startPlanLabel(subscriptionStatus)}</Button>
                  <Button type="button" variant="secondary" onClick={() => finish(true)}>Add my first booking</Button></>)
              : testSent ? <Button type="button" size="lg" onClick={() => moveTo(5)} icon={ArrowRight}>Continue</Button>
              : <Button type="button" size="lg" onClick={sendTest} loading={saving} icon={Mail}>Email me a test</Button>}
            {step === 4 && !testSent && <Button type="button" variant="ghost" onClick={() => moveTo(5)}>Skip for now</Button>}
            {step === 5 && <Button type="button" variant="ghost" onClick={() => finish(false)}>I’ll do it later</Button>}
          </div>
          {step > 1 && <div><Button type="button" variant="ghost" size="sm" icon={ArrowLeft} onClick={() => moveTo(step - 1)}>Back</Button></div>}
        </fieldset>
      </form>
    </section>
  );
}
