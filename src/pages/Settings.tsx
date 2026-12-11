import { unknownCheckinPlaceholders } from '../lib/checkinWording';
import { CheckinSettings, type ScheduleMode } from '../components/settings/CheckinSettings';
import { OwnerFeedbackAlerts } from '../components/dashboard/OwnerFeedbackAlerts';
import { ReviewLinkField } from '../components/settings/ReviewLinkHelp';
import { useState, useEffect, useMemo, type ReactNode } from 'react';
import { assessGoogleReviewUrl } from '../lib/googleReviewUrl';
import { formatHourInZone } from '../lib/timezones';
import { PropertyLocationPicker } from '../components/settings/PropertyLocationPicker';
import { analyzeSms, previewSms } from '../lib/smsSegments';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useReviewSail, type Location } from '../context/ReviewSailContext';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../integrations/supabase/client';
import {
  MapPin,
  Plus,
  Trash2,
  Globe,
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
  Hotel,
  BarChart3,
  Send,
} from 'lucide-react';
import { format, subDays } from 'date-fns';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { isStaff, isAdmin } from '../lib/roles';
import { publicReviewUrl, secondTextTemplate } from '../../supabase/functions/process-reviews/inviteEmail';
import { CHECKIN_WORDING, isStandardText, isValidSenderName, senderNameFor, standardText } from '../../supabase/functions/process-reviews/textRules';

/** The first text as it is sent: an older standard wording shows as today's. */
const firstText = (stored?: string) => !stored || isStandardText(stored) ? standardText('initial', 'en') : stored;
import { TabNav } from '../components/ui/TabNav';
import { useToast } from '../components/ui/Toast';
import { normalizeWhatsAppNumber } from '../lib/whatsapp';
import { PropertyPhotoField } from '../components/settings/PropertyPhotoField';
import PropertyQrCard from '../components/import/PropertyQrCard';
import { BillingSettings } from '../components/settings/BillingSettings';
import { TeamSettings } from '../components/settings/TeamSettings';
import { AppearanceSettings } from '../components/settings/AppearanceSettings';
import { EmptyState } from '../components/ui/EmptyState';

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
  };
}

const LEAVE_UNSAVED = 'You have unsaved changes. Leave without saving them?';

/** When the second message can go: a four-hour window from the chosen hour, cut at midnight. */
function secondMessageWindow(hour: number) {
  return `between ${formatHourInZone(hour)} and ${hour + 4 >= 24 ? 'midnight' : formatHourInZone(hour + 4)}`;
}

/** One titled group of property settings; its title names the region. */
function SettingsGroup({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-5 border-t border-line p-6">
      <div>
        <h3 className="text-base font-semibold text-ink">{title}</h3>
        <p className="mt-0.5 text-xs text-ink-muted">{note}</p>
      </div>
      {children}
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
    digestSetting,
    updateDigestSetting,
    sendTestReviewRequest,
  } = useReviewSail();
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast } = useToast();

  const activeTab = searchParams.get('tab') || 'locations';
  const activeLoc = locations.find(l => l.id === activeLocationId) || null;

  const [newLocationName, setNewLocationName] = useState('');
  const [newLocationUrl, setNewLocationUrl] = useState('');
  const [addingLocation, setAddingLocation] = useState(false);

  const [templateText, setTemplateText] = useState(activeLoc?.templateText || '');
  const [smsTemplateText, setSmsTemplateText] = useState(firstText(activeLoc?.smsTemplateText));
  const [checkinWording, setCheckinWording] = useState(activeLoc?.checkinText || CHECKIN_WORDING);
  // Shown as it will be sent: with a Google link the second message is the review invitation.
  const asksForReview = !!publicReviewUrl(activeLoc?.googlePlaceUrl);
  const [smsReminderText, setSmsReminderText] = useState(
    secondTextTemplate(activeLoc?.smsReminderText || '', asksForReview),
  );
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

  // Assessed live so the manager sees where guests will land before saving.
  const googleAssessment = useMemo(() => assessGoogleReviewUrl(googleUrl), [googleUrl]);

  const [digestEnabled, setDigestEnabled] = useState(digestSetting?.enabled ?? true);
  const [digestFrequency, setDigestFrequency] = useState<'weekly' | 'monthly'>(digestSetting?.frequency ?? 'weekly');

  const [testSending, setTestSending] = useState(false);

  useEffect(() => {
    if (activeLoc) {
      setTemplateText(activeLoc.templateText || '');
      setSmsTemplateText(firstText(activeLoc.smsTemplateText));
      setCheckinWording(activeLoc.checkinText || CHECKIN_WORDING);
      setSmsReminderText(secondTextTemplate(activeLoc.smsReminderText || '', !!publicReviewUrl(activeLoc.googlePlaceUrl)));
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
    }
  }, [activeLoc]);

  const form: ReturnType<typeof savedForm> = {
    googleUrl, sendHour, timezone, enableEmail, enableSms, senderName, midstayEnabled,
    mode, arrival, checkout, midstayDay, recoveryEmail, whatsappPhone,
  };
  const saved = activeLoc ? savedForm(activeLoc) : null;
  const unsaved = !!saved && (Object.keys(saved) as (keyof typeof saved)[]).some(k => saved[k] !== form[k]);

  // Changes live only in this form until Save Settings. Leaving used to drop
  // them without a word, so ask first: on reload or close, and on in-app links.
  useEffect(() => {
    if (!unsaved) return;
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
  }, [unsaved]);

  useEffect(() => {
    setDigestEnabled(digestSetting?.enabled ?? true);
    setDigestFrequency(digestSetting?.frequency ?? 'weekly');
  }, [digestSetting]);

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

  const handleDeleteLocation = async (id: string) => {
    try {
      await deleteLocation(id);
      toast.success('Location deleted.');
    } catch (err: any) {
      // Was console.error only, so a refused delete looked like nothing had
      // happened — the row simply stayed on screen with no explanation.
      toast.error(err.message || "Couldn't delete that location. Try again.");
    }
  };

  const handleSaveTemplate = async () => {
    if (!activeLocationId) return;
    const unknown = unknownCheckinPlaceholders(checkinWording);
    if (unknown.length) {
      toast.error(`The check-in can only use {firstName}, {locationName} and {question}. Remove ${unknown.join(', ')}.`);
      return;
    }
    try {
      await updateLocationSettings(activeLocationId, { templateText, smsTemplateText, smsReminderText, checkinText: checkinWording });
      toast.success('Templates saved.');
    } catch (err: any) {
      toast.error(err.message || "Couldn't save the templates. Try again.");
    }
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
      });
      toast.success('Location settings saved.');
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

  const handleDigestChange = async (enabled: boolean, freq?: 'weekly' | 'monthly') => {
    const f = freq || digestFrequency;
    const previous = { enabled: digestEnabled, frequency: digestFrequency };
    setDigestEnabled(enabled);
    setDigestFrequency(f);
    try {
      await updateDigestSetting(f, enabled);
    } catch (err: any) {
      // This used to console.error only, so a failed write left the toggle
      // showing the new value and the database holding the old one.
      setDigestEnabled(previous.enabled);
      setDigestFrequency(previous.frequency);
      toast.error(err.message || "Couldn't save your summary email setting. Try again.");
    }
  };


  const tabs = [
    { key: 'locations', label: 'Locations', icon: MapPin },
    { key: 'templates', label: 'Templates', icon: MessageSquare },
    { key: 'digest', label: 'Emails to you', icon: BarChart3 },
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
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-ink">Settings</h1>
        <p className="text-sm text-ink-muted mt-1">Manage locations, templates, and account settings.</p>
      </div>

      <TabNav tabs={tabs} active={activeTab} onChange={setActiveTab} />

      {/* Locations Tab: the active property's settings first, in three groups
          an owner can scan; adding another property is the rare job, so it
          waits at the bottom behind a button. */}
      {activeTab === 'locations' && (
        <div className="space-y-6">
          {activeLocationId && (
            <div className="bg-card rounded-2xl border border-line shadow-sm">
              <div className="flex items-center space-x-3 p-6">
                <div className="p-2 bg-brand-50 rounded-xl">
                  <Globe className="h-5 w-5 text-brand-600" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-ink">{activeLoc?.name || 'Location'} settings</h2>
                  <p className="text-xs text-ink-muted">Changes apply when you choose Save Settings.</p>
                </div>
              </div>
              <SettingsGroup title="Your property" note="What guests see, and the time zone every message follows.">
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
                <div>
                  <PropertyLocationPicker timezone={timezone} onChange={setTimezone} onPendingChange={setZonePending} />
                  <p className="text-[10px] text-ink-faint mt-1">
                    Every message goes out on the property’s local time.
                  </p>
                </div>
              </SettingsGroup>
              <SettingsGroup title="During the stay" note="A short check-in while guests are there, so a problem reaches you before it reaches a review.">
                <CheckinSettings enabled={midstayEnabled} setEnabled={setMidstayEnabled}
                  mode={mode} setMode={setMode} arrival={arrival} setArrival={setArrival}
                  timezone={timezone} legacyDay={midstayDay} legacyHour={sendHour}
                  offerLegacy={!activeLoc?.checkinSchedule}
                  locationName={activeLoc?.name} checkinWording={checkinWording}
                  onEditWording={() => setActiveTab('templates')} />
              </SettingsGroup>
              <SettingsGroup title="After checkout" note="Guests are asked to review their stay, then get a second message.">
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
                  {/* Named as Templates names the message it times. It used to read
                      "Preferred send hour", which sounded like it timed everything. */}
                  <label htmlFor="second-message-time" className="block text-xs font-bold text-ink mb-1">
                    Second message time · {formatHourInZone(sendHour)}
                  </label>
                  <input
                    id="second-message-time"
                    type="range"
                    aria-label="Second message time"
                    aria-valuetext={formatHourInZone(sendHour)}
                    min={0}
                    max={23}
                    value={sendHour}
                    onChange={(e) => setSendHour(Number(e.target.value))}
                    className="w-full accent-indigo-600 pointer-coarse:h-11"
                  />
                  <div className="flex justify-between text-[10px] text-ink-faint mt-1">
                    <span>00:00</span>
                    <span>12:00</span>
                    <span>23:00</span>
                  </div>
                  <p className="text-[11px] text-ink-faint mt-1">
                    The second message goes out {secondMessageWindow(sendHour)}. So does a review request that can’t go on checkout day.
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
                    <button
                      type="button" role="switch" aria-checked={enableEmail} aria-label="Email"
                      onClick={() => setEnableEmail(!enableEmail)}
                      className={`relative w-9 h-5 rounded-full transition-colors after:absolute after:-inset-3 ${
                        enableEmail ? 'bg-brand-600' : 'bg-line'
                      }`}
                    >
                      <span className={`absolute top-0.5 left-0.5 w-4 h-4 bg-card rounded-full shadow-sm transition-transform ${
                        enableEmail ? 'translate-x-4' : ''
                      }`} />
                    </button>
                  </div>
                  <div className="flex items-center justify-between p-3 bg-canvas rounded-xl border border-line">
                    <div className="flex items-center space-x-2">
                      {enableSms ? <MessageCircle className="h-4 w-4 text-brand-500" /> : <BellOff className="h-4 w-4 text-ink-faint" />}
                      <span className="text-sm font-semibold text-ink">Text messages (SMS)</span>
                    </div>
                    <button
                      type="button" role="switch" aria-checked={enableSms} aria-label="Text messages (SMS)"
                      onClick={() => setEnableSms(!enableSms)}
                      className={`relative w-9 h-5 rounded-full transition-colors after:absolute after:-inset-3 ${
                        enableSms ? 'bg-brand-600' : 'bg-line'
                      }`}
                    >
                      <span className={`absolute top-0.5 left-0.5 w-4 h-4 bg-card rounded-full shadow-sm transition-transform ${
                        enableSms ? 'translate-x-4' : ''
                      }`} />
                    </button>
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
                  <p className="text-[11px] text-ink-faint mt-1">Guests can open a WhatsApp chat with this number. Include + and the country code. Saving it does not send messages.</p>
                </div>
                {/* The printed help code: how guests at the property reach you. It
                    used to sit on Add guests, though it isn't a way to add a guest. */}
                {activeLoc && <PropertyQrCard locationId={activeLoc.id} locationName={activeLoc.name}
                  publicHelpSlug={activeLoc.publicHelpSlug} headingLevel="h4" />}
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
                Sends one real request to {session?.user?.email}. The Test Send guest remains in your list
                so its links keep working. Test stays receive no automatic retries or reminders.
              </p>
            </div>
          )}

          {/* Your properties, then adding one */}
          <div className="bg-card rounded-2xl border border-line shadow-sm overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-line bg-canvas/50">
              <h2 className="text-lg font-bold text-ink">Your properties</h2>
              {locations.length > 0 && !showAddLocation && (
                <button type="button" onClick={() => setShowAddLocation(true)}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline pointer-coarse:min-h-11">
                  <Plus className="h-4 w-4" aria-hidden="true" />Add another property
                </button>
              )}
            </div>
            {locations.length === 0 ? (
              <EmptyState
                icon={MapPin}
                size="sm"
                bare
                className="px-6 py-8"
                title="No locations created yet"
                description="Add your first property below."
              />
            ) : (
              <div className="divide-y divide-line">
                {locations.map((loc) => (
                  <div key={loc.id} className="px-6 py-4 flex items-center justify-between hover:bg-canvas/50 transition-colors">
                    <div className="flex items-center space-x-3">
                      <div className="p-2 bg-brand-50 rounded-lg">
                        <Hotel className="h-4 w-4 text-brand-600" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-ink">{loc.name}</p>
                        <p className="text-xs text-ink-faint">{loc.googlePlaceUrl || 'No Google URL set'}</p>
                      </div>
                    </div>
                    <div className="flex items-center space-x-2">
                      {loc.id === activeLocationId && (
                        <span className="text-xs bg-brand-50 text-brand-700 px-2 py-0.5 rounded-full font-semibold border border-brand-200">
                          Active
                        </span>
                      )}
                      {loc.id !== activeLocationId && (
                        <button
                          onClick={() => setActiveLocationId(loc.id)}
                          className="text-xs text-brand-600 hover:text-brand-800 font-semibold pointer-coarse:min-h-11 pointer-coarse:px-2"
                        >
                          Switch
                        </button>
                      )}
                      <button
                        onClick={() => handleDeleteLocation(loc.id)}
                        className="p-1.5 hover:bg-critical-soft rounded-lg text-ink-faint hover:text-critical transition-colors pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                        title="Delete location"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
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
        </div>
      )}

      {/* Templates Tab */}
      {activeTab === 'templates' && (
        <div className="space-y-6">
          {!activeLocationId ? (
            <EmptyState
              icon={MessageSquare}
              size="sm"
              title="Select a location first"
              description="Choose a location from the Locations tab to manage its templates."
            />
          ) : (
            <div className="bg-card rounded-2xl border border-line shadow-sm p-6 space-y-6">
              <div className="flex items-center space-x-3">
                <div className="p-2 bg-brand-50 rounded-xl">
                  <MessageSquare className="h-5 w-5 text-brand-600" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-ink">Message Templates</h2>
                  <p className="text-xs text-ink-muted">Customize the invitation message for email and SMS.</p>
                </div>
              </div>

              <div className="space-y-4">
                <div>
                  <label htmlFor="checkin-message" className="block text-xs font-bold text-ink mb-1">Check-in message</label>
                  <p className="text-[11px] text-ink-faint mb-1">Sent during the stay, when check-ins are on, by text or email.</p>
                  <textarea
                    id="checkin-message"
                    rows={3}
                    value={checkinWording}
                    onChange={(e) => setCheckinWording(e.target.value)}
                    className="w-full rounded-xl border-line shadow-sm focus:border-brand-500 focus:ring-brand-500 text-sm py-2.5 px-3 border bg-card resize-y"
                  />
                  <SmsMeter template={`${checkinWording.replace(/{question}/g, 'How was your first night?')} {reviewLink} Stop texts via the link`} locationName={activeLoc?.name} />
                  <p className="text-[11px] text-ink-faint mt-1">
                    Variables: {'{firstName}'}, {'{locationName}'}, {'{question}'} (“How are you settling in?”, “How was your first night?”, or on the old Day-N schedule “How is your stay going?”). ReviewSail adds the link to reach you, and in a text how to stop texts.
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-bold text-ink mb-1">Email Template</label>
                  <p className="text-[11px] text-ink-faint mb-1">Sent on checkout day, 3 hours after checkout.</p>
                  <textarea
                    rows={4}
                    value={templateText}
                    onChange={(e) => setTemplateText(e.target.value)}
                    className="w-full rounded-xl border-line shadow-sm focus:border-brand-500 focus:ring-brand-500 text-sm py-2.5 px-3 border bg-card resize-y"
                  />
                  <p className="text-[11px] text-ink-faint mt-1">
                    Variables: {'{firstName}'}, {'{lastName}'}, {'{locationName}'}, {'{reviewLink}'}
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-bold text-ink mb-1">SMS Template</label>
                  <textarea
                    rows={3}
                    value={smsTemplateText}
                    onChange={(e) => setSmsTemplateText(e.target.value)}
                    className="w-full rounded-xl border-line shadow-sm focus:border-brand-500 focus:ring-brand-500 text-sm py-2.5 px-3 border bg-card resize-y"
                  />
                  <SmsMeter template={smsTemplateText} locationName={activeLoc?.name} />
                  <p className="text-[11px] text-ink-faint mt-1">
                    Variables: {'{firstName}'}, {'{lastName}'}, {'{locationName}'}, {'{reviewLink}'}
                  </p>
                  <p className="text-[11px] text-ink-faint mt-1">
                    Guests with a Swedish number get the standard texts in Swedish. Wording you write yourself is sent as you wrote it.
                  </p>
                </div>
                <div>
                  <label htmlFor="second-text" className="block text-xs font-bold text-ink mb-1">Second text message</label>
                  <textarea
                    id="second-text"
                    rows={3}
                    value={smsReminderText}
                    onChange={(e) => setSmsReminderText(e.target.value)}
                    className="w-full rounded-xl border-line shadow-sm focus:border-brand-500 focus:ring-brand-500 text-sm py-2.5 px-3 border bg-card resize-y"
                  />
                  <SmsMeter template={smsReminderText} locationName={activeLoc?.name} />
                  <p className="text-[11px] text-ink-faint mt-1">
                    {asksForReview
                      ? 'Sent the next morning to guests who haven’t opened Google yet. {reviewLink} opens Google Maps.'
                      : "Sent 3 days later if the guest hasn't responded."}
                  </p>
                </div>
                <button
                  onClick={handleSaveTemplate}
                  className="bg-brand-600 text-white font-semibold py-2.5 px-4 rounded-xl hover:bg-brand-700 transition-colors flex items-center space-x-2"
                >
                  <CheckCircle className="h-4 w-4" />
                  <span>Save Templates</span>
                </button>
              </div>

            </div>
          )}
        </div>
      )}

      {/* Digest Tab */}
      {activeTab === 'digest' && (
        <div className="bg-card rounded-2xl border border-line shadow-sm p-6 space-y-6">
          <div className="flex items-center space-x-3">
            <div className="p-2 bg-brand-50 rounded-xl">
              <BarChart3 className="h-5 w-5 text-brand-600" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-ink">Summary email</h2>
              <p className="text-xs text-ink-muted">How guests rated their stays, and what they said.</p>
            </div>
          </div>

          <div className="flex items-center justify-between p-4 bg-canvas rounded-xl border border-line">
            <div>
              <span id="summary-email-label" className="text-sm font-semibold text-ink">Summary email</span>
              <p className="text-xs text-ink-faint mt-0.5">
                {digestEnabled ? `On: you get it every ${digestFrequency === 'weekly' ? 'week' : 'month'}.` : 'Off. You won’t get summary emails.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={digestEnabled}
              aria-labelledby="summary-email-label"
              onClick={() => handleDigestChange(!digestEnabled)}
              className={`relative w-9 h-5 rounded-full transition-colors after:absolute after:-inset-3 ${
                digestEnabled ? 'bg-brand-600' : 'bg-line'
              }`}
            >
              <span className={`absolute top-0.5 left-0.5 w-4 h-4 bg-card rounded-full shadow-sm transition-transform ${
                digestEnabled ? 'translate-x-4' : ''
              }`} />
            </button>
          </div>

          {digestEnabled && (
            <div className="flex space-x-2">
              {(['weekly', 'monthly'] as const).map((freq) => (
                <button
                  key={freq}
                  type="button"
                  aria-pressed={digestFrequency === freq}
                  onClick={() => handleDigestChange(true, freq)}
                  className={`flex-1 py-2.5 px-4 rounded-xl text-sm font-semibold border transition-colors ${
                    digestFrequency === freq
                      ? 'bg-brand-600 text-white border-brand-600'
                      : 'bg-card text-ink-muted border-line hover:bg-canvas'
                  }`}
                >
                  {freq === 'weekly' ? 'Weekly' : 'Monthly'}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {/* Moved here from the Guest feedback page, which is now just the messages. */}
      {activeTab === 'digest' && <OwnerFeedbackAlerts />}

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
/**
 * SMS is billed per segment, and a single non-GSM-7 character (emoji, curly
 * apostrophe, em-dash) more than halves the segment size. Neither is visible
 * while typing, so show both live — measured against rendered values, since
 * {reviewLink} is 12 characters here but ~60 in the real message.
 */
function SmsMeter({ template, locationName }: { template: string; locationName?: string }) {
  const rendered = previewSms(template, { locationName: locationName || 'Seaside Inn' });
  const { encoding, units, segments, remaining, offendingCharacter } = analyzeSms(rendered);

  if (!template.trim()) return null;

  const overOneSegment = segments > 1;
  const tone = offendingCharacter || overOneSegment ? 'text-caution' : 'text-ink-faint';

  return (
    <div className={`text-[11px] mt-1 ${tone}`}>
      <span className="font-semibold">
        {units} characters &middot; {segments} SMS segment{segments === 1 ? '' : 's'}
      </span>
      {!overOneSegment && !offendingCharacter && (
        <span className="text-ink-faint"> &middot; {remaining} left before a second segment</span>
      )}
      {offendingCharacter && (
        <span> &middot; &ldquo;{offendingCharacter}&rdquo; forces {encoding}, cutting each segment from 160 to 70 characters</span>
      )}
      {overOneSegment && !offendingCharacter && (
        <span> &middot; costs {segments}x per send</span>
      )}
    </div>
  );
}
