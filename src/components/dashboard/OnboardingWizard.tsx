import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ExternalLink } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { useReviewSail, type Location } from '../../context/ReviewSailContext';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../integrations/supabase/client';
import { isAdmin } from '../../lib/roles';
import { assessGoogleReviewUrl } from '../../lib/googleReviewUrl';
import { propertyNameProblem } from '../../lib/hostWording';
import { FindReviewLink, type LinkRoute } from '../settings/ReviewLinkHelp';
import { PropertyLocationPicker } from '../settings/PropertyLocationPicker';
import { countryOfZone } from '../../lib/propertyTime';
import { leaveForCheckout } from '../../lib/redirect';
import { Button } from '../ui/Button';
import { Notice } from '../ui/Notice';
import { cn } from '../../lib/utils';
import { BookingsStep, chosenChannelManager, initialBookingsChoice, type BookingsChoice } from './BookingsStep';
import { CheckinStep } from './CheckinStep';
import { SetupPreview } from './SetupPreview';
import { BookingSitesField } from '../settings/BookingSitesField';
import { bookingSitesKey, onlyAirbnb, type BookingSite } from '../../lib/bookingSites';
import { checkinAnswered, checkinChanges, checkinOptions, initialCheckin, type CheckinChoice } from '../../lib/checkinChoice';
import { readOwnerAlerts } from '../../lib/ownerAlerts';
import { clearSetupDraft, readSetupDraft, savedSetup, writeSetupDraft } from '../../lib/setupDraft';
import { clearSetupReady, markSetupReady, onSaveSetup } from '../../lib/setupFocus';
import { replyToAddress } from '../../../supabase/functions/process-reviews/inviteEmail';
import { PLAN_PRICE_MONTHLY, TRIAL_DAYS, hasPlan, startPlanLabel } from '../../lib/plan';

const STEPS = ['Your property', 'Google reviews', 'During the stay', 'Bookings'];
const LAST = STEPS.length;
type Field = 'name' | 'country' | 'contact' | 'google';
/** Everything setup asks for, as typed. `alerts` is null until the host touches the box. */
type SetupValues = {
  name: string; timezone: string; contact: string; sites: BookingSite[] | null; googleUrl: string;
  checkin: CheckinChoice; bookings: BookingsChoice; alerts: boolean | null;
};
const progressKey = (id: string) => `reviewsail:setup:v1:${id}`;
/** Set when the host leaves the last step to pay, so coming back paid finishes setup. */
const payingKey = (id: string) => `reviewsail:setup-paying:v1:${id}`;

const hasLink = (url: string) => !['empty', 'invalid'].includes(assessGoogleReviewUrl(url).kind);

/** The step this device last had open; null when it has none. Setup once had a fifth. */
function savedStep(id: string): number | null {
  try {
    const saved = Number(localStorage.getItem(progressKey(id)));
    return Number.isInteger(saved) && saved >= 1 && saved <= 5 ? Math.min(saved, LAST) : null;
  } catch { return null; }
}

function initialStep(location: Location): number {
  if (!location.name.trim() || location.name === 'Main Location') return 1;
  const saved = savedStep(location.id);
  if (saved) return saved;
  // "Save and finish later" can leave the first step half done.
  if (!countryOfZone(location.timezone) || !location.recoveryEmail) return 1;
  return hasLink(location.googlePlaceUrl) ? 3 : 2;
}

export function OnboardingWizard() {
  const { locations, activeLocationId } = useReviewSail();
  const { role } = useAuth();
  const location = locations.find(item => item.id === activeLocationId);
  if (!location || location.onboardingComplete) return null;
  if (!isAdmin(role)) return <Notice tone="info" title="Your property is being set up">An administrator needs to finish setting up {location.name}. You can still review existing guest feedback.</Notice>;
  // A new property gets a new form instance; values and pending saves cannot
  // carry across to the property selected in the header.
  return <PropertySetup key={location.id} location={location} />;
}

function PropertySetup({ location }: { location: Location }) {
  const { locations, updateLocationSettings, completeOnboarding, sendTestReviewRequest, subscriptionStatus, hasStripePlan, subscribe, openBillingPortal } = useReviewSail();
  const [searchParams] = useSearchParams();
  const paid = hasPlan(subscriptionStatus);
  const { session, accountId } = useAuth();
  const ownEmail = session?.user?.email ?? '';
  // Been past the check-ins on this device, so what is saved there is their answer.
  const [pastCheckins] = useState(() => savedStep(location.id) === LAST);
  // Problem alerts are off until a host turns them on, and new hosts never
  // found the switch. A new host's first setup turns them on, with a box they
  // can untick. A host adding another property already chose, in Settings.
  const offerAlerts = locations.length === 1 && !!accountId && !!ownEmail;
  // The alerts are saved with the check-ins. Where those are answered, show the
  // choice the host made, once it has been read, not the default.
  const [firstTime] = useState(() => offerAlerts && !checkinAnswered(location, pastCheckins));
  const [savedAlerts, setSavedAlerts] = useState<boolean | null>(firstTime ? true : null);
  const [draft] = useState(() => readSetupDraft<SetupValues>(location));
  const [editedAlerts, setEditedAlerts] = useState<boolean | null>(draft.alerts ?? null);
  const alerts = editedAlerts ?? savedAlerts;
  const [step, setStep] = useState(() => initialStep(location));
  const [name, setName] = useState(draft.name ?? (location.name === 'Main Location' ? '' : location.name));
  // Where the property is, never the host's device: a new property starts on UTC, which means "not chosen".
  const [timezone, setTimezone] = useState(draft.timezone ?? (location.timezone || 'UTC'));
  const [zonePending, setZonePending] = useState(false);
  const [googleUrl, setGoogleUrl] = useState(draft.googleUrl ?? (location.googlePlaceUrl || ''));
  const [suggestedCheckin] = useState(() => initialCheckin(location, pastCheckins));
  const [checkinCards] = useState(() => checkinOptions(location, pastCheckins));
  const [checkin, setCheckin] = useState<CheckinChoice>(draft.checkin ?? suggestedCheckin);
  const arrival = location.usualArrival || '16:00';
  // Most hosts want replies at the address they signed up with.
  const [contact, setContact] = useState(draft.contact ?? (location.recoveryEmail || ownEmail));
  const [bookings, setBookings] = useState(() => draft.bookings ?? initialBookingsChoice(location.channelManager));
  const [sites, setSites] = useState<BookingSite[] | null>(draft.sites !== undefined ? draft.sites : location.bookingSites ?? null);
  const [saving, setSaving] = useState(false);
  const [test, setTest] = useState<'sending' | 'sent' | null>(null);
  const [error, setError] = useState('');
  // What a refused save found, by field: each message sits beside its own, and the cursor goes to the first.
  const [problems, setProblems] = useState<Partial<Record<Field, string>>>({});
  const heading = useRef<HTMLHeadingElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const googleInput = useRef<HTMLInputElement>(null);
  const contactInput = useRef<HTMLInputElement>(null);
  const placePicker = useRef<HTMLDivElement>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (firstTime) return;
    void (async () => {
      try {
        // EGRESS-COST: one small row, once per visit to an unfinished setup.
        const { data, error } = await supabase.rpc('get_owner_alert_status_v1', { p_known_version: null });
        if (error) return;
        const { enabled: on } = readOwnerAlerts(data);
        // A choice saved while this was on its way is the newer one.
        if (mounted.current) setSavedAlerts(current => current ?? on);
      } catch { /* Unknown: the box stays away and the saved choice is left alone. */ }
    })();
  }, [firstTime]);
  // What this form was filled from, plus what it has saved itself. A change made
  // elsewhere while it is open leaves this behind, so the draft gives way to it.
  const [basis, setBasis] = useState(location);
  const saveSettings = async (changes: Partial<Location>) => {
    await updateLocationSettings(location.id, changes);
    if (mounted.current) setBasis(current => ({ ...current, ...changes }));
  };
  const saved = savedSetup(basis);
  useEffect(() => {
    const values: SetupValues = { name, timezone, contact, sites, googleUrl, checkin, bookings, alerts: editedAlerts };
    writeSetupDraft(location.id, saved, values);
  }, [location.id, saved, name, timezone, contact, sites, googleUrl, checkin, bookings, editedAlerts]);
  const previousStep = useRef(step);
  useEffect(() => {
    if (previousStep.current !== step) heading.current?.focus();
    previousStep.current = step;
  }, [step]);
  const assessment = assessGoogleReviewUrl(googleUrl);
  const [linkRoute, setLinkRoute] = useState<LinkRoute | null>(null);
  const moveTo = (next: number) => {
    if (!mounted.current) return;
    setTest(null);
    setError('');
    setProblems({});
    setStep(next);
    try { localStorage.setItem(progressKey(location.id), String(next)); } catch { /* Saved property fields still allow resuming. */ }
  };
  const refuse = (found: Partial<Record<Field, string>>) => {
    setError('');
    setProblems(found);
    if (found.name) nameInput.current?.focus();
    else if (found.country) {
      // The time zone question, when the country is chosen but has several clocks.
      const [country, zone] = Array.from(placePicker.current?.querySelectorAll('select') ?? []);
      (zonePending && zone ? zone : country)?.focus();
    } else if (found.contact) contactInput.current?.focus();
    else googleInput.current?.focus();
  };
  // Typing into the field a message is about answers it.
  const answered = (field: Field) => setProblems(({ [field]: _answered, ...rest }) => rest);
  const stepProblems = (): Partial<Record<Field, string>> => {
    if (step === 2) return assessment.kind === 'invalid' ? { google: assessment.message } : {};
    if (step !== 1) return {};
    const nameProblem = name.trim() ? propertyNameProblem(name) : 'Enter the property name your guests will recognise.';
    const countryProblem = zonePending ? 'Choose the time zone the property is in.'
      : !countryOfZone(timezone) ? 'Choose the country the property is in.' : null;
    // The sender's own rule: an address it would leave out never gets the guest's reply.
    const contactProblem = !contact.trim() ? 'Enter the email address guests can reach you at.'
      : !replyToAddress(contact) ? 'Check this email address. It should look like you@example.com.' : null;
    return {
      ...(nameProblem && { name: nameProblem }),
      ...(countryProblem && { country: countryProblem }),
      ...(contactProblem && { contact: contactProblem }),
    };
  };
  /** Runs one save or send at a time, and says on the page why it failed. */
  const attempt = async (work: () => Promise<void>, fallback: string) => {
    if (saving) return;
    setSaving(true);
    setError('');
    setProblems({});
    try { await work(); } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : fallback);
    } finally { if (mounted.current) setSaving(false); }
  };
  const saveProperty = () => saveSettings({ name: name.trim(), timezone, recoveryEmail: contact.trim() });
  const saveGoogle = async () => {
    // An emptied box removes a link saved earlier.
    if (googleUrl.trim() || location.googlePlaceUrl) await saveSettings({ googlePlaceUrl: assessment.normalized });
  };
  const saveCheckin = async () => {
    const changes = checkinChanges(location, checkin);
    if (changes) await saveSettings(changes);
  };
  const saveBookings = async () => {
    const channelManager = chosenChannelManager(bookings);
    const changes: Partial<Location> = {
      ...(channelManager !== (location.channelManager ?? null) && { channelManager }),
      ...(bookingSitesKey(sites) !== bookingSitesKey(location.bookingSites) && { bookingSites: sites }),
    };
    if (Object.keys(changes).length) await saveSettings(changes);
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    // The last step has its own buttons.
    if (saving || step === LAST) return;
    const found = stepProblems();
    if (Object.keys(found).length) { refuse(found); return; }
    void attempt(async () => {
      if (step === 1) await saveProperty();
      else if (step === 2) await saveGoogle();
      else {
        await saveCheckin();
        if (offerAlerts && alerts !== null) await saveAlerts(alerts);
      }
      moveTo(step + 1);
    }, 'We couldn’t save your changes. Please try again.');
  };
  // "Save and finish later": whatever is complete on this step, asking for nothing.
  const saveSoFar = async () => {
    const found = stepProblems();
    if (step === 1) {
      const changes: Partial<Location> = {
        ...(!found.name && name.trim() !== location.name && { name: name.trim() }),
        ...(!found.country && timezone !== location.timezone && { timezone }),
        ...(!found.contact && contact.trim() !== location.recoveryEmail && { recoveryEmail: contact.trim() }),
      };
      if (Object.keys(changes).length) await saveSettings(changes);
    } else if (step === 2) {
      if (!found.google && assessment.normalized !== (location.googlePlaceUrl || '')) await saveGoogle();
    } else if (step === 3) {
      // Not a suggestion the host may never have looked at.
      if (checkin !== suggestedCheckin) await saveCheckin();
      if (offerAlerts && editedAlerts !== null) await saveAlerts(editedAlerts);
    } else await saveBookings();
  };
  const latestSave = useRef(saveSoFar);
  latestSave.current = saveSoFar;
  useEffect(() => onSaveSetup(() => latestSave.current()), []);
  // The same call as Settings > Emails to you, and the same check of its answer.
  const saveAlerts = async (on: boolean) => {
    // Until it is saved it counts as unsaved, so leaving after a failure keeps it.
    setEditedAlerts(on);
    const { data, error } = await supabase.rpc('set_owner_alert_preference_v1', { p_enabled: on, p_account_id: accountId });
    if (error || data?.enabled !== on || data?.accountId !== accountId) {
      throw new Error(on
        ? 'We couldn’t turn on problem alerts. Try again, or untick the box and turn them on later in Settings.'
        : 'We couldn’t save your problem alerts choice. Please try again.');
    }
    setSavedAlerts(on);
    setEditedAlerts(null);
  };
  // The real message after checkout, to the signed-in person's own email. It
  // works before a plan; the sender and the database allow a few a day. The
  // sender reads the saved property, so what was typed is saved first.
  const sendTest = () => {
    if (saving) return;
    const found = stepProblems();
    if (Object.keys(found).length) { refuse(found); return; }
    void attempt(async () => {
      await saveProperty();
      if (!mounted.current) return;
      setTest('sending');
      const result = await sendTestReviewRequest();
      if (!mounted.current) return;
      setTest(result.success ? 'sent' : null);
      if (!result.success) setError(result.error || 'We couldn’t send the test. Try again in a minute.');
    }, 'We couldn’t send the test. Try again in a minute.');
  };
  // A failed payment is fixed in the billing portal; checkout would refuse it.
  const pastDue = subscriptionStatus === 'past_due';
  // The ready screen (SetupReady) takes over as soon as setup is complete. The
  // database starts a new account's free trial in the same step.
  const finish = () => attempt(async () => {
    await saveBookings();
    markSetupReady(location.id);
    try { await completeOnboarding(location.id); } catch (err) { clearSetupReady(); throw err; }
    try { localStorage.removeItem(progressKey(location.id)); localStorage.removeItem(payingKey(location.id)); } catch { /* Nonessential progress storage. */ }
    clearSetupDraft(location.id);
  }, 'Setup couldn’t be completed. Please try again.');
  // Setup stays open while the host pays: one who backs out of Stripe is still
  // on this step, and one who pays comes back to have it finished below.
  const startPlan = () => attempt(async () => {
    await saveBookings();
    const result = pastDue ? await openBillingPortal() : await subscribe();
    if (!result.success || !result.url) {
      throw new Error(result.error && result.error !== 'no_customer' ? result.error : `Couldn’t open ${pastDue ? 'billing' : 'checkout'}. Please try again.`);
    }
    try { localStorage.setItem(payingKey(location.id), 'yes'); } catch { /* They finish this step themself instead. */ }
    leaveForCheckout(result.url);
  }, 'Couldn’t start checkout. Please try again.');
  // Stripe sends a host back with checkout_success only once checkout is done;
  // the plan can take a moment longer to show up here.
  const returnedPaid = step === LAST && (paid || searchParams.get('checkout_success') === 'true');
  const finishedPaying = useRef(false);
  useEffect(() => {
    if (!returnedPaid || finishedPaying.current) return;
    try { if (localStorage.getItem(payingKey(location.id)) !== 'yes') return; } catch { return; }
    finishedPaying.current = true;
    void finish();
  }, [returnedPaid]);
  const labelClass = 'mb-1.5 block text-sm font-semibold text-ink';
  const inputClass = 'h-12 w-full rounded-[10px] border border-brand-200 bg-card px-3.5 text-base text-ink placeholder:text-ink-muted aria-[invalid=true]:border-critical';
  const primaryClass = 'h-12 rounded-[10px] bg-[hsl(206_100%_31%)] px-[22px] text-base font-semibold hover:bg-[hsl(216_100%_29%)]';
  const quietClass = 'h-12 rounded-[10px] px-3.5 text-base font-semibold text-brand-700 hover:text-brand-800';
  // Nobody to message: no promises about messages, and no trial to pay for them.
  const airbnbOnly = onlyAirbnb(sites);
  const google = hasLink(googleUrl);
  const newTrial = !airbnbOnly && !paid && subscriptionStatus !== 'canceled' && !pastDue;
  const needsPlan = !airbnbOnly && !paid && !newTrial;
  const [title, intro] = [
    ['What do guests call your place?', 'Watch the message fill in as you type.'],
    ['Add your Google review link', 'Every guest gets a button to review you on Google, whatever they rate you.'],
    ['Check in while guests are still there?', 'One short message, so you hear about a problem in time to fix it.'],
    ['How will bookings get here?', airbnbOnly ? 'Your Airbnb stays are kept here for your records.' : 'Add each booking before the guest arrives. ReviewSail does the rest.'],
  ][step - 1];
  const planBox = newTrial ? ['Your free trial starts when you finish', `${TRIAL_DAYS} days free, then ${PLAN_PRICE_MONTHLY}. All your properties included. No card needed.`]
    : pastDue ? ['Your payment needs attention', 'Nothing goes to guests until your payment is fixed.']
    : [`${PLAN_PRICE_MONTHLY}, all your properties included`, hasStripePlan ? 'Nothing goes to guests until you restart your plan.'
      : 'Your free trial has ended. Nothing goes to guests until you start your plan.'];
  const alertClass = 'rounded-lg bg-critical-soft p-3 text-sm text-critical';
  const problemId = (field: Field) => problems[field] ? `setup-error-${field}` : undefined;
  const problemNote = (field: Field) => problems[field] ? <p id={problemId(field)} role="alert" className={cn(alertClass, 'mt-1.5')}>{problems[field]}</p> : null;
  const back = step > 1 && <Button type="button" variant="ghost" className={quietClass} onClick={() => moveTo(step - 1)}>Back</Button>;
  return (
    <section className="setup flex-1 bg-canvas" aria-label="Property setup">
      {/* noValidate: the messages beside the fields say more than the browser's own. */}
      <form noValidate onSubmit={save} className="setup-grid" aria-busy={saving}>
        <fieldset disabled={saving} className="setup-fields min-w-0">
          <p className="text-sm font-semibold text-ink-muted">Step {step} of {LAST}: {STEPS[step - 1]}</p>
          <div role="progressbar" aria-label="Setup progress" aria-valuemin={1} aria-valuemax={LAST} aria-valuenow={step} className="mt-2.5 grid grid-cols-4 gap-1.5">
            {STEPS.map((each, index) => <span key={each} className={cn('h-1.5 rounded-full', index < step ? 'bg-brand-700' : 'bg-line')} />)}
          </div>
          <h1 ref={heading} tabIndex={-1} className="mt-6 text-[26px] font-bold leading-[1.15] tracking-[-0.02em] text-ink outline-none sm:text-[30px]">{title}</h1>
          <p className="mt-2 text-base text-ink-muted">{intro}</p>
          <div className="mt-5 space-y-5">
            {step === 1 && <>
              <div>
                <label htmlFor="onboarding-name" className={labelClass}>Property name</label>
                <input ref={nameInput} id="onboarding-name" value={name} onChange={event => { setName(event.target.value); setTest(null); answered('name'); }} placeholder="The Harbour Inn" autoComplete="organization" aria-invalid={!!problems.name || undefined} aria-describedby={problemId('name')} className={inputClass} />
                {problemNote('name')}
              </div>
              {/* A pick in either select answers the message; changes bubble up to here. */}
              <div ref={placePicker} onChange={() => answered('country')}>
                <PropertyLocationPicker timezone={timezone} onChange={setTimezone} onPendingChange={setZonePending}
                  invalid={!!problems.country} errorId={problemId('country')} quietPrompt
                  labelClassName={labelClass} selectClassName={inputClass} />
                {problemNote('country')}
              </div>
              {/* Shown to guests on the help page and used as the reply address on their emails. */}
              <div>
                <label htmlFor="onboarding-contact" className={labelClass}>Email guests can reply to</label>
                <input ref={contactInput} id="onboarding-contact" type="email" autoComplete="email" className={inputClass} value={contact}
                  onChange={event => { setContact(event.target.value); answered('contact'); }} aria-invalid={!!problems.contact || undefined}
                  aria-describedby={['onboarding-contact-note', problemId('contact')].filter(Boolean).join(' ')} />
                {problemNote('contact')}
                <p id="onboarding-contact-note" className="mt-1.5 text-sm text-ink-muted">Guests also see it when they need to reach you.</p>
              </div>
            </>}
            {step === 2 && <>
              {!assessment.opensReviewComposer && <FindReviewLink route={linkRoute} onChoose={setLinkRoute} />}
              <div>
                <label htmlFor="onboarding-google" className={labelClass}>Google review link</label>
                <input ref={googleInput} id="onboarding-google" value={googleUrl} onChange={event => { setGoogleUrl(event.target.value); answered('google'); }} placeholder={linkRoute === 'place' ? 'ChIJ…' : 'https://g.page/r/…/review'} className={inputClass}
                  aria-invalid={assessment.kind === 'invalid' || undefined} aria-describedby={['onboarding-google-note', problemId('google')].filter(Boolean).join(' ')} />
                {problemNote('google')}
                <p id="onboarding-google-note" aria-live="polite" className={cn('text-sm', assessment.opensReviewComposer ? 'font-semibold text-positive' : assessment.kind === 'invalid' ? 'text-critical' : 'text-ink-muted', googleUrl.trim() && !problems.google && 'mt-2')}>
                  {!googleUrl.trim() || problems.google ? null : assessment.opensReviewComposer ? 'Link added. The button is now on the guest’s page.' : assessment.message}
                </p>
                {google && <a href={assessment.normalized} target="_blank" rel="noopener noreferrer" className="mt-1.5 inline-flex items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline pointer-coarse:min-h-11">Check that it opens your place <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /></a>}
              </div>
            </>}
            {step === 3 && <>
              <CheckinStep choice={checkin} options={checkinCards} onChange={setCheckin} arrival={arrival} timezone={timezone}
                legacyDay={location.midstayDay ?? 2} legacyHour={location.preferredSendHour ?? 10} />
              {offerAlerts && alerts !== null && <div className="flex items-start gap-3">
                <input id="onboarding-alerts" type="checkbox" checked={alerts} onChange={event => setEditedAlerts(event.target.checked)}
                  aria-describedby="onboarding-alerts-note" className="mt-0.5 h-5 w-5 shrink-0 accent-brand-600" />
                <div>
                  <label htmlFor="onboarding-alerts" className="text-[15px] text-ink">Email me if a guest reports a problem or gives 1–3 stars</label>
                  <p id="onboarding-alerts-note" className="mt-0.5 break-words text-sm text-ink-muted">Sent to {ownEmail}. You can turn this off in Settings.</p>
                </div>
              </div>}
            </>}
            {step === LAST && <>
              <BookingsStep choice={bookings} onChange={setBookings} labelClass={labelClass} inputClass={inputClass} />
              <BookingSitesField sites={sites} onChange={setSites} />
              {(newTrial || needsPlan) && <div className="rounded-xl bg-[#00306b] p-[18px] text-white">
                <p className="text-lg font-bold leading-snug">{planBox[0]}</p>
                <p className="mt-1 text-[15px] leading-normal text-[#d5e6f5]">{planBox[1]}</p>
              </div>}
            </>}
          </div>
        </fieldset>
        <SetupPreview step={step} location={location} name={name} google={google} checkin={checkin} arrival={arrival} timezone={timezone}
          airbnb={airbnbOnly ? 'all' : sites?.includes('airbnb') ? 'some' : 'none'}
          action={step !== 1 ? undefined : <div aria-live="polite" className="text-center text-[15px] text-ink">
            {test === 'sent' ? <p className="max-w-[328px]"><span className="font-semibold">Sent to {ownEmail}.</span> It can take a minute. Open it on your phone and tap through it.</p>
              : test === 'sending' ? <p>Sending now. It can take up to 10 seconds.</p>
              : <Button type="button" variant="secondary" disabled={saving} onClick={sendTest} className="h-11 w-full rounded-[10px] border-brand-700 px-[18px] text-[15px] font-semibold text-brand-700 sm:w-auto">Email me this message</Button>}
          </div>} />
        <fieldset disabled={saving} className="setup-actions min-w-0">
          {error && <p role="alert" className={cn(alertClass, 'mb-3')}>{error}</p>}
          <div role="group" aria-label={step === LAST ? 'Finish setup' : 'Next step'} className="flex flex-wrap items-center gap-2">
            {step < LAST ? <Button type="submit" loading={saving && !test} className={cn(primaryClass, 'max-sm:w-full')}>Continue</Button>
              : <Button type="button" onClick={needsPlan ? startPlan : finish} loading={saving} className={cn(primaryClass, 'max-sm:w-full')}>
                {needsPlan ? startPlanLabel(subscriptionStatus, hasStripePlan) : 'Finish setup'}
              </Button>}
            {back}
            {step === 2 && !google && <Button type={googleUrl.trim() ? 'button' : 'submit'} variant="ghost" className={quietClass} onClick={googleUrl.trim() ? () => moveTo(3) : undefined}>Add it later</Button>}
            {step === LAST && needsPlan && <Button type="button" variant="ghost" className={quietClass} onClick={finish}>Not yet</Button>}
          </div>
        </fieldset>
      </form>
    </section>
  );
}
