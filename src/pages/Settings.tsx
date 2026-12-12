import { CheckinSettings, type ScheduleMode } from '../components/settings/CheckinSettings';
import { EmailsToYou } from '../components/settings/EmailsToYou';
import { Switch } from '../components/ui/Switch';
import { ReviewLinkField } from '../components/settings/ReviewLinkHelp';
import { useState, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { assessGoogleReviewUrl } from '../lib/googleReviewUrl';
import { formatHourInZone } from '../lib/timezones';
import { PropertyLocationPicker } from '../components/settings/PropertyLocationPicker';
import { BookingSitesField } from '../components/settings/BookingSitesField';
import { bookingSitesKey, takesSite, type BookingSite } from '../lib/bookingSites';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useReviewSail, type Location } from '../context/ReviewSailContext';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../integrations/supabase/client';
import {
  MapPin,
  Plus,
  Trash2,
  MessageSquare,
  Clock,
  Bell,
  BellOff,
  UserPlus,
  Shield,
  AlertTriangle,
  RefreshCw,
  CheckCircle,
  CheckCircle2,
  ExternalLink,
  AlertCircle,
  Sparkles,
  Zap,
  MessageCircle,
  Key,
  EyeOff,
  Eye,
  LogOut,
  User as UserIcon,
  Settings2,
  Info,
  Mail,
  Send,
} from 'lucide-react';
import { format, subDays } from 'date-fns';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { isStaff, isAdmin } from '../lib/roles';
import { isValidSenderName, senderNameFor } from '../../supabase/functions/process-reviews/textRules';
import { TabNav } from '../components/ui/TabNav';
import { useToast } from '../components/ui/Toast';
import { normalizeWhatsAppNumber } from '../lib/whatsapp';
import { PropertyPhotoField } from '../components/settings/PropertyPhotoField';
import PropertyQrCard from '../components/import/PropertyQrCard';
import { BillingSettings } from '../components/settings/BillingSettings';
import { TeamSettings } from '../components/settings/TeamSettings';
import { AppearanceSettings } from '../components/settings/AppearanceSettings';
import { EmptyState } from '../components/ui/EmptyState';
import { Button } from '../components/ui/Button';
import { holdPropertySwitch } from '../lib/propertySwitchGuard';
import { GuestMessages, savedWording, type MessageDraft } from '../components/settings/GuestMessages';

/** The Locations form as the saved property fills it: anything else is unsaved. */
function savedForm(loc: Location) {
  return {
    googleUrl: loc.googlePlaceUrl || '',
    sendHour: loc.preferredSendHour ?? 10,
    // UTC means no one has said where the property is; the host's own zone is no guess at that.
    timezone: loc.timezone || 'UTC',
    enableEmail: loc.enableEmail ?? true,
    enableSms: loc.enableSms ?? true,
    senderName: loc.smsSenderName ?? '',
    midstayEnabled: loc.midstayEnabled ?? true,
    mode: (loc.checkinSchedule ?? 'legacy') as ScheduleMode,
    arrival: loc.usualArrival || '16:00',
    checkout: loc.usualCheckout || '11:00',
    midstayDay: loc.midstayDay ?? 2,
    recoveryEmail: loc.recoveryEmail ?? '',
    whatsappPhone: loc.whatsappPhone ?? '',
    sites: bookingSitesKey(loc.bookingSites),
  };
}

const LEAVE_UNSAVED = 'You have unsaved changes. Leave without saving them?';

/**
 * The reminder's hour runs 09–16: its window is four hours, and every other
 * message goes between 09:00 and 20:00. The database still takes 0–23, so an
 * hour saved before this limit is shown as it is until the host moves it.
 */
const REMINDER_HOURS = { first: 9, last: 16 };

/** When the second message can go: a four-hour window from the chosen hour, cut at midnight. */
function secondMessageWindow(hour: number) {
  return `between ${formatHourInZone(hour)} and ${hour + 4 >= 24 ? 'midnight' : formatHourInZone(hour + 4)}`;
}

/** One titled group of property settings; its title names the region. */
function SettingsGroup({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="border-t border-line p-6 first:border-t-0 md:grid md:grid-cols-[13rem_minmax(0,1fr)] md:gap-8">
      <div className="mb-5 md:mb-0">
        <h3 className="text-base font-semibold text-ink">{title}</h3>
        <p className="mt-0.5 text-xs text-ink-muted">{note}</p>
      </div>
      <div className="min-w-0 space-y-5">{children}</div>
    </section>
  );
}

export default function SettingsPage() {
  const navigate = useNavigate();
  const { session, role } = useAuth();
  const {
    locations,
    orders,
    customers,
    reviewRequests,
    feedbacks,
    activeLocationId,
    setActiveLocationId,
    addLocation,
    deleteLocation,
    updateLocationSettings,
    sendTestReviewRequest,
  } = useReviewSail();
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast } = useToast();

  const activeTab = searchParams.get('tab') || 'locations';
  const activeLoc = locations.find(l => l.id === activeLocationId) || null;

  const [newLocationName, setNewLocationName] = useState('');
  const [newLocationUrl, setNewLocationUrl] = useState('');
  const [addingLocation, setAddingLocation] = useState(false);

  // The message open in Settings → Messages. Held here, so it survives a look at another tab.
  const [messageDraft, setMessageDraft] = useState<MessageDraft | null>(null);
  const messageUnsaved = !!activeLoc && !!messageDraft && messageDraft.text !== savedWording(activeLoc, messageDraft.key);
  const [googleUrl, setGoogleUrl] = useState(activeLoc?.googlePlaceUrl || '');
  const [sendHour, setSendHour] = useState(activeLoc?.preferredSendHour ?? 10);
  const [timezone, setTimezone] = useState(activeLoc?.timezone || 'UTC');
  const [zonePending, setZonePending] = useState(false);
  const [enableEmail, setEnableEmail] = useState(activeLoc?.enableEmail ?? true);
  const [enableSms, setEnableSms] = useState(activeLoc?.enableSms ?? true);
  const [senderName, setSenderName] = useState(activeLoc?.smsSenderName ?? '');
  const senderNameOk = !senderName.trim() || isValidSenderName(senderName.trim());
  const shownSender = senderNameFor(senderNameOk ? senderName.trim() : '', activeLoc?.name);
  const [midstayEnabled, setMidstayEnabled] = useState(activeLoc?.midstayEnabled ?? true);
  const [showAddLocation, setShowAddLocation] = useState(false);
  const [mode, setMode] = useState<ScheduleMode>(activeLoc?.checkinSchedule ?? 'legacy');
  const [arrival, setArrival] = useState(activeLoc?.usualArrival || '16:00');
  const [checkout, setCheckout] = useState(activeLoc?.usualCheckout || '11:00');
  const [midstayDay, setMidstayDay] = useState(activeLoc?.midstayDay ?? 2);
  const [recoveryEmail, setRecoveryEmail] = useState(activeLoc?.recoveryEmail ?? '');
  const [whatsappPhone, setWhatsappPhone] = useState(activeLoc?.whatsappPhone ?? '');
  const [sites, setSites] = useState<BookingSite[] | null>(activeLoc?.bookingSites ?? null);

  // Assessed live so the manager sees where guests will land before saving.
  const googleAssessment = useMemo(() => assessGoogleReviewUrl(googleUrl), [googleUrl]);


  const [testSending, setTestSending] = useState(false);

  useEffect(() => {
    if (activeLoc) {
      const saved = savedForm(activeLoc);
      setGoogleUrl(saved.googleUrl);
      setSendHour(saved.sendHour);
      setTimezone(saved.timezone);
      setEnableEmail(saved.enableEmail);
      setEnableSms(saved.enableSms);
      setSenderName(saved.senderName);
      setMidstayEnabled(saved.midstayEnabled);
      setMode(saved.mode);
      setArrival(saved.arrival);
      setCheckout(saved.checkout);
      setMidstayDay(saved.midstayDay);
      setRecoveryEmail(saved.recoveryEmail);
      setWhatsappPhone(saved.whatsappPhone);
      setSites(activeLoc.bookingSites ?? null);
    }
  }, [activeLoc]);
  // Another property's messages start closed.
  useEffect(() => { setMessageDraft(null); }, [activeLoc?.id]);

  const form: ReturnType<typeof savedForm> = {
    googleUrl, sendHour, timezone, enableEmail, enableSms, senderName, midstayEnabled,
    mode, arrival, checkout, midstayDay, recoveryEmail, whatsappPhone, sites: bookingSitesKey(sites),
  };
  const saved = activeLoc ? savedForm(activeLoc) : null;
  const unsaved = !!saved && (Object.keys(saved) as (keyof typeof saved)[]).some(k => saved[k] !== form[k]);

  // Changes live only in this form until Save Settings, and a message's wording
  // until its Save. Leaving used to drop them without a word, so ask first: on
  // reload or close, and on in-app links.
  const leaveUnsaved = unsaved || messageUnsaved;
  useEffect(() => {
    if (!leaveUnsaved) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!link || (link.target && link.target !== '_self')) return;
      const to = new URL(link.href, window.location.href);
      if (to.origin !== window.location.origin || to.pathname === window.location.pathname) return;
      if (!window.confirm(LEAVE_UNSAVED)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    // Capture runs before the router's own click handler can navigate.
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [leaveUnsaved]);
  // Opening another property, here or from the top bar, resets this form and
  // closes the message being edited, so that asks first too.
  const openName = activeLoc?.name;
  useEffect(() => {
    if (!leaveUnsaved) return;
    return holdPropertySwitch(() =>
      window.confirm(`You have unsaved changes to ${openName || 'this property'}. Switch property without saving them?`));
  }, [leaveUnsaved, openName]);

  // The property menu in the top bar links here with ?add=property: open the
  // form, then drop the flag so a reload or Back does not reopen it.
  const newLocationField = useRef<HTMLInputElement>(null);
  const addRequested = searchParams.get('add') === 'property';
  useEffect(() => {
    if (!addRequested) return;
    setShowAddLocation(true);
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.delete('add');
      return next;
    }, { replace: true });
  }, [addRequested, setSearchParams]);
  // The form opens at the bottom of a long page, so bring it to the host.
  useEffect(() => {
    if (!showAddLocation) return;
    const field = newLocationField.current;
    field?.scrollIntoView?.({ block: 'center' });
    field?.focus({ preventScroll: true });
  }, [showAddLocation]);

  const handleAddLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLocationName.trim()) return;
    setAddingLocation(true);
    const newLoc = await addLocation(newLocationName.trim(), newLocationUrl.trim() || undefined);
    if (newLoc) {
      setNewLocationName('');
      setShowAddLocation(false);
      setNewLocationUrl('');
      setActiveLocationId(newLoc.id);
    }
    setAddingLocation(false);
  };

  // Deleting a property takes its stays, their messages and what guests wrote
  // with it (the database cascades), so the bin only asks; Delete does it.
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const handleDeleteLocation = async (loc: Location) => {
    setDeleting(true);
    try {
      await deleteLocation(loc.id);
      setConfirmingDelete(null);
      toast.success(`Deleted ${loc.name}.`);
    } catch (err: any) {
      // Was console.error only, so a refused delete looked like nothing had
      // happened — the row simply stayed on screen with no explanation.
      toast.error(err.message || "Couldn't delete that property. Try again.");
    } finally {
      setDeleting(false);
    }
  };
  const deleteWarning = (loc: Location) => {
    const stays = orders.filter(order => order.locationId === loc.id).length;
    const notes = feedbacks.some(feedback => feedback.locationId === loc.id);
    const goes = ['its settings and messages'];
    if (stays) goes.push(stays === 1 ? 'its one stay and its message history' : `its ${stays} stays and their message history`);
    if (notes) goes.push('what guests wrote to you about it');
    const list = goes.length === 1 ? goes[0] : `${goes.slice(0, -1).join(', ')} and ${goes[goes.length - 1]}`;
    return `This deletes ${loc.name}: ${list}. It can’t be undone.`;
  };

  const handleSaveGeneral = async () => {
    if (!activeLocationId) return;
    const normalizedWhatsApp = whatsappPhone.trim() ? normalizeWhatsAppNumber(whatsappPhone) : null;
    if (whatsappPhone.trim() && !normalizedWhatsApp) {
      toast.error('Enter the WhatsApp number with a + and country code, for example +46 70 123 4567.');
      return;
    }
    if (!senderNameOk) {
      toast.error('Fix the text sender name first.');
      return;
    }
    if (zonePending) {
      toast.error('Choose the time zone the property is in.');
      return;
    }
    try {
      await updateLocationSettings(activeLocationId, {
        // Normalized so a pasted Place ID is stored as a usable review link.
        googlePlaceUrl: googleAssessment.normalized,
        preferredSendHour: sendHour,
        timezone,
        enableEmail,
        enableSms,
        smsSenderName: senderName.trim(),
        checkinSchedule: mode === 'legacy' ? null : mode,
        usualArrival: arrival,
        usualCheckout: checkout,
        midstayEnabled,
        midstayDay,
        recoveryEmail,
        whatsappPhone: normalizedWhatsApp || '',
        bookingSites: sites,
      });
      toast.success('Settings saved.');
    } catch (err: any) {
      toast.error(err.message || "Couldn't save the settings. Try again.");
    }
  };

  const handleTestSend = async () => {
    setTestSending(true);
    const result = await sendTestReviewRequest();
    setTestSending(false);
    if (result.success) {
      toast.success(
        `${result.message} Test recipient: ${session?.user?.email}. The test guest stays in your list so its feedback link keeps working.`,
        { duration: 8000 }
      );
    } else {
      toast.error(result.error || "Couldn't send the test request.");
    }
  };

  const tabs = [
    { key: 'locations', label: 'Property', icon: MapPin },
    { key: 'templates', label: 'Messages', icon: MessageSquare },
    { key: 'digest', label: 'Emails to you', icon: Mail, startsGroup: true },
    { key: 'team', label: 'Team', icon: UserPlus },
    { key: 'billing', label: 'Billing', icon: Zap },
    { key: 'account', label: 'Account', icon: Shield },
  ];

  const setActiveTab = (tab: string) => {
    // Merge rather than replace: passing a bare object dropped every other
    // query parameter, so switching tabs discarded things like ?access_denied.
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.set('tab', tab);
      return next;
    });
  };

  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-ink">Settings</h1>
        <p className="text-sm text-ink-muted mt-1">Your properties, the messages guests get, and your account.</p>
      </div>

      <TabNav tabs={tabs} active={activeTab} onChange={setActiveTab} />

      {/* Property tab: which property is open, then its settings in groups an
          owner can scan, then the printed help code and, last, deleting it. */}
      {activeTab === 'locations' && (
        <div className="space-y-6">
          {activeLoc && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              {locations.length > 1 ? (
                <div className="flex min-w-0 items-center gap-2">
                  <span className="text-sm text-ink-muted">Editing</span>
                  {/* Switches through setActiveLocationId, which asks first while there are unsaved changes. */}
                  <select aria-label="Property" value={activeLoc.id} onChange={(e) => setActiveLocationId(e.target.value)}
                    className="min-w-0 max-w-full truncate rounded-xl border border-line bg-card py-2 pl-3 pr-9 text-base font-semibold text-ink shadow-sm focus:border-brand-500 focus:ring-brand-500">
                    {locations.map(loc => <option key={loc.id} value={loc.id}>{loc.name}</option>)}
                  </select>
                </div>
              ) : (
                <h2 className="min-w-0 truncate text-sm text-ink-muted">
                  Editing <span className="text-lg font-semibold text-ink">{activeLoc.name}</span>
                </h2>
              )}
              {!showAddLocation && (
                <button type="button" onClick={() => setShowAddLocation(true)}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline pointer-coarse:min-h-11">
                  <Plus className="h-4 w-4" aria-hidden="true" />Add a property
                </button>
              )}
            </div>
          )}
          {(showAddLocation || locations.length === 0) && (
            <form onSubmit={handleAddLocation} className="bg-card rounded-2xl border border-line shadow-sm p-6 space-y-4">
              <div className="flex items-center space-x-3">
                <div className="p-2 bg-brand-50 rounded-xl">
                  <MapPin className="h-5 w-5 text-brand-600" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-ink">Add a property</h2>
                  <p className="text-xs text-ink-muted">Create a new property under your account.</p>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="new-location-name" className="block text-xs font-bold text-ink mb-1">Property name</label>
                  <input
                    ref={newLocationField}
                    id="new-location-name"
                    type="text"
                    required
                    value={newLocationName}
                    onChange={(e) => setNewLocationName(e.target.value)}
                    placeholder="Oceanview Villa"
                    className="w-full rounded-xl border-line shadow-sm focus:border-brand-500 focus:ring-brand-500 text-sm py-2.5 px-3 border bg-card"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-ink mb-1">Google Place URL (optional)</label>
                  <input
                    type="text"
                    value={newLocationUrl}
                    onChange={(e) => setNewLocationUrl(e.target.value)}
                    placeholder="https://g.page/..."
                    className="w-full rounded-xl border-line shadow-sm focus:border-brand-500 focus:ring-brand-500 text-sm py-2.5 px-3 border bg-card"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={addingLocation || !newLocationName.trim()}
                className="flex items-center space-x-2 bg-brand-600 text-white font-semibold py-2.5 px-4 rounded-xl hover:bg-brand-700 transition-colors disabled:opacity-50"
              >
                {addingLocation ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                <span>{addingLocation ? 'Adding…' : 'Add property'}</span>
              </button>
            </form>
          )}
          {activeLocationId && (
            <div className="bg-card rounded-2xl border border-line shadow-sm">
              <SettingsGroup title="Your property" note="What guests see, where they book, and the time zone every message follows.">
                {activeLoc && <PropertyPhotoField key={activeLoc.id} property={activeLoc} />}
                <div>
                  <ReviewLinkField htmlFor="google-review-link">
                  <input
                    id="google-review-link"
                    type="text"
                    value={googleUrl}
                    onChange={(e) => setGoogleUrl(e.target.value)}
                    placeholder="https://g.page/r/.../review"
                    className="w-full rounded-xl border-line shadow-sm focus:border-brand-500 focus:ring-brand-500 text-sm py-2.5 px-3 border bg-card"
                  />
                  {googleUrl.trim() && googleAssessment.message && (
                    <div
                      className={`mt-2 text-xs p-2.5 rounded-lg flex items-start space-x-1.5 ${
                        googleAssessment.opensReviewComposer
                          ? 'text-positive bg-positive-soft'
                          : googleAssessment.kind === 'listing-link'
                            ? 'text-caution bg-caution-soft'
                            : 'text-critical bg-critical-soft'
                      }`}
                    >
                      {googleAssessment.opensReviewComposer
                        ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        : <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />}
                      <span>{googleAssessment.message}</span>
                    </div>
                  )}
                  {googleAssessment.normalized && googleAssessment.kind !== 'invalid' && (
                    <a
                      href={googleAssessment.normalized}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-2 text-xs text-brand-600 hover:text-brand-700 inline-flex items-center space-x-1 pointer-coarse:min-h-11"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>Preview what guests see</span>
                    </a>
                  )}
                  </ReviewLinkField>
                </div>
                <PropertyLocationPicker timezone={timezone} onChange={setTimezone} onPendingChange={setZonePending} />
                <BookingSitesField sites={sites} onChange={setSites} />
              </SettingsGroup>
              <SettingsGroup title="During the stay" note="A short check-in while guests are there, so a problem reaches you before it reaches a review.">
                <CheckinSettings enabled={midstayEnabled} setEnabled={setMidstayEnabled}
                  mode={mode} setMode={setMode} arrival={arrival} setArrival={setArrival}
                  timezone={timezone} legacyDay={midstayDay} legacyHour={sendHour}
                  offerLegacy={!activeLoc?.checkinSchedule}
                  exampleCollapsed
                  locationName={activeLoc?.name}
                  checkinWording={messageDraft?.key === 'checkin' ? messageDraft.text : activeLoc ? savedWording(activeLoc, 'checkin') : undefined}
                  onEditWording={() => {
                    setActiveTab('templates');
                    if (activeLoc && !messageDraft) setMessageDraft({ key: 'checkin', text: savedWording(activeLoc, 'checkin') });
                  }} />
              </SettingsGroup>
              <SettingsGroup title="After checkout" note="Guests get the “How was your stay?” message, then a reminder.">
                <div>
                  <label htmlFor="usual-checkout" className="block text-xs font-bold text-ink mb-1">Usual checkout time</label>
                  <input
                    id="usual-checkout"
                    type="time"
                    value={checkout}
                    onChange={(e) => e.target.value && setCheckout(e.target.value)}
                    className="rounded-xl border border-line bg-card px-3 py-2 text-sm"
                  />
                  <p className="text-[11px] text-ink-faint mt-1">
                    Guests are asked about their stay 3 hours after this, on checkout day, and never after 20:00.
                  </p>
                </div>
                <div>
                  {/* Named as Settings → Messages names the message it times. It used to read
                      "Preferred send hour", which sounded like it timed everything. */}
                  <label htmlFor="second-message-time" className="block text-xs font-bold text-ink mb-1">
                    Reminder time · {formatHourInZone(sendHour)}
                  </label>
                  <input
                    id="second-message-time"
                    type="range"
                    aria-label="Reminder time"
                    aria-valuetext={formatHourInZone(sendHour)}
                    min={REMINDER_HOURS.first}
                    max={REMINDER_HOURS.last}
                    value={sendHour}
                    onChange={(e) => setSendHour(Number(e.target.value))}
                    className="w-full accent-indigo-600 pointer-coarse:h-11"
                  />
                  <div className="flex justify-between text-[10px] text-ink-faint mt-1">
                    <span>{formatHourInZone(REMINDER_HOURS.first)}</span>
                    <span>{formatHourInZone(REMINDER_HOURS.last)}</span>
                  </div>
                  {(sendHour < REMINDER_HOURS.first || sendHour > REMINDER_HOURS.last) && (
                    <p className="text-[11px] font-medium text-caution mt-1">That’s at night. Move the slider to a daytime hour.</p>
                  )}
                  <p className="text-[11px] text-ink-faint mt-1">
                    The reminder goes out {secondMessageWindow(sendHour)}. So does a “How was your stay?” message that can’t go on checkout day.
                    {mode === 'legacy' && midstayEnabled && ' The older check-in uses this time too.'}
                  </p>
                </div>
              </SettingsGroup>
              <SettingsGroup title="How guests reach you" note="How messages are sent, and how guests can contact you.">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="flex items-center justify-between p-3 bg-canvas rounded-xl border border-line">
                    <div className="flex items-center space-x-2">
                      {enableEmail ? <Send className="h-4 w-4 text-brand-500" /> : <BellOff className="h-4 w-4 text-ink-faint" />}
                      <span className="text-sm font-semibold text-ink">Email</span>
                    </div>
                    <Switch checked={enableEmail} onChange={setEnableEmail} label="Email" />
                  </div>
                  <div className="flex items-center justify-between p-3 bg-canvas rounded-xl border border-line">
                    <div className="flex items-center space-x-2">
                      {enableSms ? <MessageCircle className="h-4 w-4 text-brand-500" /> : <BellOff className="h-4 w-4 text-ink-faint" />}
                      <span className="text-sm font-semibold text-ink">Text messages (SMS)</span>
                    </div>
                    <Switch checked={enableSms} onChange={setEnableSms} label="Text messages (SMS)" />
                  </div>
                </div>
                {enableSms && (
                  <div>
                    <label htmlFor="sms-sender-name" className="block text-xs font-bold text-ink mb-1">Text sender name</label>
                    <input
                      id="sms-sender-name"
                      type="text"
                      maxLength={11}
                      value={senderName}
                      onChange={(e) => setSenderName(e.target.value)}
                      placeholder={senderNameFor(null, activeLoc?.name)}
                      aria-invalid={!senderNameOk}
                      aria-describedby="sms-sender-name-hint"
                      className={`w-full rounded-xl shadow-sm focus:border-brand-500 focus:ring-brand-500 text-sm py-2.5 px-3 border bg-card ${
                        senderNameOk ? 'border-line' : 'border-critical'
                      }`}
                    />
                    <p id="sms-sender-name-hint" className={`text-[11px] mt-1 ${senderNameOk ? 'text-ink-faint' : 'text-critical'}`}>
                      {senderNameOk
                        ? `Guests see “${shownSender}” as the sender of your texts. Guests can’t reply to a name, so texts link to a page where they can stop them.`
                        : 'Use up to 11 plain letters, digits or spaces, with no å, ä or ö.'}
                    </p>
                  </div>
                )}
                <div>
                  <label htmlFor="host-contact-email" className="block text-xs font-bold text-ink mb-1">Your contact email</label>
                  <input
                    id="host-contact-email"
                    type="email"
                    value={recoveryEmail}
                    onChange={(e) => setRecoveryEmail(e.target.value)}
                    placeholder="manager@myhotel.com"
                    className="w-full rounded-xl border-line shadow-sm focus:border-brand-500 focus:ring-brand-500 text-sm py-2.5 px-3 border bg-card"
                  />
                  <p className="text-[11px] text-ink-faint mt-1">Guests see this address when they need to reach you directly.</p>
                </div>
                <div>
                  <label htmlFor="host-whatsapp-phone" className="block text-xs font-bold text-ink mb-1">Host WhatsApp number (optional)</label>
                  <input id="host-whatsapp-phone" type="tel" inputMode="tel" autoComplete="tel"
                    value={whatsappPhone} onChange={(e) => setWhatsappPhone(e.target.value)}
                    placeholder="+46 70 123 4567"
                    className="w-full rounded-xl border-line shadow-sm focus:border-brand-500 focus:ring-brand-500 text-sm py-2.5 px-3 border bg-card" />
                  <p className="text-[11px] text-ink-faint mt-1">Guests can open a WhatsApp chat with you. Include + and the country code.</p>
                </div>
              </SettingsGroup>
              {/* A direct child of the card, so while there is something to save it
                  can stick to the bottom of the screen anywhere in the settings. The
                  negative offset matches the page's own padding (p-4 md:p-8), which
                  would otherwise leave a strip of page showing below the bar. */}
              <div className={`flex flex-wrap items-center gap-3 border-t border-line px-6 py-4 ${unsaved
                ? 'sticky -bottom-4 z-10 bg-card shadow-[0_-6px_16px_-8px_rgba(0,0,0,0.25)] md:-bottom-8'
                : ''}`}>
                <div className="flex items-center">
                  <button
                    onClick={handleSaveGeneral}
                    className="bg-brand-600 text-white font-semibold py-2.5 px-4 rounded-xl hover:bg-brand-700 transition-colors flex items-center space-x-2"
                  >
                    <CheckCircle className="h-4 w-4" />
                    <span>Save Settings</span>
                  </button>
                  <span role="status" className={unsaved ? 'ml-3 text-sm font-medium text-caution' : ''}>
                    {unsaved ? 'Unsaved changes' : ''}
                  </span>
                </div>

                {/* Proves the whole loop — template, sender, links — in one click.
                    It sends what is saved, so on a phone it steps aside while there
                    are unsaved changes and the bar stays one row high. */}
                <button
                  onClick={handleTestSend}
                  disabled={testSending}
                  className={`bg-card text-ink font-semibold py-2.5 px-4 rounded-xl border border-line hover:bg-canvas transition-colors flex items-center space-x-2 disabled:opacity-50 ${unsaved ? 'max-sm:hidden' : ''}`}
                >
                  {testSending
                    ? <RefreshCw className="h-4 w-4 animate-spin" />
                    : <Send className="h-4 w-4 text-brand-500" />}
                  <span>{testSending ? 'Sending…' : 'Send a test to myself'}</span>
                </button>
              </div>
              <p className="px-6 pb-6 text-[10px] text-ink-faint">
                Sends one real request to {session?.user?.email}. The test guest stays in your guest list.
              </p>
            </div>
          )}
          {/* The printed help code: how guests at the property reach you. Save
              Settings doesn't change it, so it sits outside the form. */}
          {activeLoc && <PropertyQrCard locationId={activeLoc.id} locationName={activeLoc.name}
            publicHelpSlug={activeLoc.publicHelpSlug} takesAirbnb={takesSite(sites, 'airbnb')} />}
          {activeLoc && (confirmingDelete === activeLoc.id ? (
            <div className="space-y-3 rounded-xl border border-critical/30 bg-critical-soft/40 p-4">
              <p className="text-sm font-semibold text-ink">Delete {activeLoc.name}?</p>
              <p className="text-sm text-ink">{deleteWarning(activeLoc)}</p>
              <div className="flex flex-wrap gap-3">
                <Button variant="danger" icon={Trash2} loading={deleting} onClick={() => void handleDeleteLocation(activeLoc)}>Delete</Button>
                <Button variant="ghost" disabled={deleting} onClick={() => setConfirmingDelete(null)}>Keep</Button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirmingDelete(activeLoc.id)}
              className="inline-flex items-center gap-1.5 px-1 text-sm font-medium text-critical hover:underline pointer-coarse:min-h-11">
              <Trash2 className="h-4 w-4" aria-hidden="true" />Delete this property
            </button>
          ))}

        </div>
      )}

      {/* Templates Tab */}
      {activeTab === 'templates' && (
        <div className="space-y-6">
          {!activeLocationId ? (
            <EmptyState
              icon={MessageSquare}
              size="sm"
              title="Add a property first"
              description="Messages belong to a property. Add one in the Property tab."
            />
          ) : (
            activeLoc && (
              <GuestMessages
                property={activeLoc}
                draft={messageDraft}
                onDraftChange={setMessageDraft}
                onSave={(changes) => updateLocationSettings(activeLoc.id, changes)}
                onOpenLocations={() => setActiveTab('locations')}
              />
            )
          )}
        </div>
      )}

      {/* Emails to you: problem alerts and the summary email. */}
      {activeTab === 'digest' && <EmailsToYou />}

      {/* Team Tab */}
      {activeTab === 'team' && <TeamSettings />}

      {/* Billing Tab */}
      {activeTab === 'billing' && (
        <div className="space-y-6">
          <BillingSettings />
        </div>
      )}

      {/* Account Tab */}
      {activeTab === 'account' && (
        <div className="space-y-6">
          <AppearanceSettings />

          {/*
            This card used to be headed "Sign Out" with a button also labelled
            "Sign Out" — the same two words either side of a sentence that added
            nothing. The section is about who is signed in on this device; the
            button is the only thing that needs to say "Sign out".
          */}
          <div className="bg-card rounded-2xl border border-line shadow-sm p-6 space-y-4">
            <div className="flex items-center space-x-3">
              <div className="p-2 bg-brand-50 rounded-xl">
                <UserIcon className="h-5 w-5 text-brand-600" />
              </div>
              <div className="min-w-0">
                <h2 className="text-lg font-bold text-ink">Signed in</h2>
                <p className="text-xs text-ink-muted truncate">
                  {session?.user?.email ?? 'This device'}
                  {role ? ` · ${isAdmin(role) ? 'Administrator' : 'Staff'}` : ''}
                </p>
              </div>
            </div>
            <button
              onClick={async () => {
                await supabase.auth.signOut();
                navigate('/login', { replace: true });
              }}
              className="bg-muted text-ink font-semibold py-2.5 px-4 rounded-xl hover:bg-line transition-colors flex items-center space-x-2"
            >
              <LogOut className="h-4 w-4" />
              <span>Sign out</span>
            </button>
          </div>

          {!isStaff(role) && (
            <div className="bg-card rounded-2xl border border-critical/20 shadow-sm p-6 space-y-4">
              <div className="flex items-center space-x-3">
                <div className="p-2 bg-critical-soft rounded-xl">
                  <AlertTriangle className="h-5 w-5 text-critical" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-critical">Account deletion temporarily paused</h2>
                  <p className="text-sm text-ink-muted">Contact support to review billing and team access before account removal. Self-service deletion is unavailable while we improve its recovery safeguards. Your data and subscription have not been changed.</p>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

    </div>
  );
}
