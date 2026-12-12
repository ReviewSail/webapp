import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useReviewSail } from '../context/ReviewSailContext';
import { useAuth } from '../context/AuthContext';
import { isAdmin } from '../lib/roles';
import PropertyQrCard from '../components/import/PropertyQrCard';
import CsvImportWizard from '../components/import/CsvImportWizard';
import GuestLinkCard from '../components/import/GuestLinkCard';
import { cn } from '../lib/utils';
import {
  CheckCircle,
  AlertTriangle,
  AlertCircle,
  UserPlus,
  RefreshCw,
  BookOpen,
  X,
  ChevronDown,
  ChevronUp,
  Calendar,
  Mail,
  Phone as PhoneIcon,
  User,
  Download,
  Building2,
  type LucideIcon,
} from 'lucide-react';
import {
  RESERVATION_SOURCES,
  buildTemplateCsv,
  downloadCsv,
  type ReservationSource,
} from '../lib/csvImport';
import { guestFormError } from '../lib/guestForm';
import { phoneExample } from '../lib/phoneExample';
import { propertyToday } from '../lib/timezones';
import { AIRBNB_KEPT, isAirbnbStay, looksLikeAirbnb } from '../lib/airbnb';
import { takesSite, type BookingSite } from '../lib/bookingSites';

/**
 * How the guest booked decides what the host can do, so the page asks that
 * first and shows only what fits. It used to show every route at once, with
 * the list's template buttons at the top of the page, far from the upload.
 * Only the ways this property's guests book are offered (lib/bookingSites):
 * one way needs no question at all. Airbnb stays are never messaged, so
 * Airbnb has no tab; its stays can still be added, and say so.
 */
type BookingPath = 'direct' | 'booking';
// A host's bookings mostly come one way, so the last choice opens next time.
const PATH_KEY = 'reviewsail:add-guests-path';
const savedPath = (): BookingPath | null => {
  try {
    const saved = localStorage.getItem(PATH_KEY);
    return saved === 'booking' || saved === 'direct' ? saved : null;
  } catch {
    return null;
  }
};

/** The upload tab, named for the sites the host takes. */
function uploadPath(sites: BookingSite[] | null): { label: string; intro: string } {
  const booking = takesSite(sites, 'booking_com'), other = takesSite(sites, 'other');
  if (booking && other) return { label: 'Booking.com & others', intro: 'Upload the reservations list from Booking.com, Expedia or VRBO. Add anyone the list leaves out, such as a guest with no email, by hand.' };
  if (booking) return { label: 'Booking.com', intro: 'Upload the reservations list from Booking.com. Add anyone the list leaves out, such as a guest with no email, by hand.' };
  return { label: 'Other sites', intro: 'Upload the reservations list from Expedia, VRBO or another booking site. Add anyone the list leaves out, such as a guest with no email, by hand.' };
}

// The same field style as Settings. These had no background of their own, so
// in dark mode they showed the browser's grey and looked switched off.
const fieldClass = 'w-full rounded-xl border border-line bg-card text-ink shadow-sm focus:border-brand-500 focus:ring-brand-500 text-sm py-2.5 px-3 disabled:opacity-60';

export default function SyncGuests() {
  const { addCustomer, addOrder, addReviewRequest, activeLocationId, locations, resetGuestLink } = useReviewSail();
  const { role } = useAuth();
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [chosenPath, setChosenPath] = useState<BookingPath | null>(savedPath);
  const choosePath = (key: string) => {
    const next = key as BookingPath;
    setChosenPath(next);
    try { localStorage.setItem(PATH_KEY, next); } catch { /* private mode: just not remembered */ }
  };

  // Modal & Accordion State
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const [openSection, setOpenSection] = useState<'booking' | 'expedia' | null>('booking');

  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    // Chosen by the host, like the source: a guessed today sends "How was your
    // stay?" today to a guest who may not have arrived yet.
    checkoutDate: '',
    checkinDate: '', expectedArrival: '',
    // Chosen by the host every time: a guessed Direct is how Airbnb stays slip in.
    source: '' as ReservationSource | '',
  });
  // A stay that began before today misses its check-in; only worth saying when check-ins are on.
  const activeLocation = locations.find(location => location.id === activeLocationId);
  const sites = activeLocation?.bookingSites ?? null;
  const upload = uploadPath(sites);
  const paths: { key: BookingPath; label: string; icon: LucideIcon }[] = [
    ...(takesSite(sites, 'direct') ? [{ key: 'direct' as const, label: 'Direct', icon: User }] : []),
    ...(takesSite(sites, 'booking_com') || takesSite(sites, 'other') ? [{ key: 'booking' as const, label: upload.label, icon: Building2 }] : []),
  ];
  const path = paths.find(each => each.key === chosenPath)?.key ?? paths[0]?.key ?? null;
  // Not on the old Day-N schedule, which doesn't look at when a booking was
  // added, and not for an Airbnb stay, which gets no messages at all.
  const arrivedAlready = !!formData.checkinDate && activeLocation?.midstayEnabled !== false
    && activeLocation?.checkinSchedule != null && !isAirbnbStay(formData.source)
    && formData.checkinDate < propertyToday(activeLocation?.timezone || 'UTC').slice(0, 10);
  // Check-ins need the check-in date, on either schedule. Only worth saying
  // while the stay is still to come: after checkout there is nothing to miss.
  const missesCheckins = activeLocation?.midstayEnabled !== false && !isAirbnbStay(formData.source)
    && !formData.checkinDate && !!formData.checkoutDate
    && formData.checkoutDate > propertyToday(activeLocation?.timezone || 'UTC').slice(0, 10);

  const toggleSection = (section: 'booking' | 'expedia') => {
    setOpenSection(prev => prev === section ? null : section);
  };

  // The same rules as editing a guest and as the spreadsheet upload (lib/guestForm).
  const validateForm = () => {
    const problem = guestFormError(formData);
    if (problem) setFeedback({ type: 'error', message: problem });
    return !problem;
  };

  const handleDownloadTemplate = () => {
    downloadCsv('reviewsail-guest-template.csv', buildTemplateCsv());
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!activeLocationId) {
      setFeedback({ type: 'error', message: 'Please select a property location first.' });
      return;
    }
    
    if (!validateForm()) return;

    setLoading(true);
    try {
      const customer = await addCustomer({
        firstName: formData.firstName.trim(),
        lastName: formData.lastName.trim(),
        email: formData.email.trim() || null,
        phone: formData.phone.trim() || null,
      });

      if (customer) {
        const order = await addOrder({
          customerId: customer.id,
          locationId: activeLocationId,
          checkoutDate: formData.checkoutDate,
          checkinDate: formData.checkinDate || undefined,
          expectedArrival: formData.expectedArrival || undefined,
          source: formData.source || null,
          status: 'completed',
        });

        if (order) {
          await addReviewRequest(order.id);
          setFormData({
            firstName: '',
            lastName: '',
            email: '',
            phone: '',
            checkoutDate: '',
            checkinDate: '', expectedArrival: '',
            // Keep the source: an owner adding walk-ins is adding several.
            source: formData.source,
          });
          setFeedback({ type: 'success', message: `Added ${customer.firstName} ${customer.lastName}.` });
        } else {
          setFeedback({ type: 'error', message: 'Customer added, but failed to create guest checkout order.' });
        }
      } else {
        setFeedback({ type: 'error', message: 'Failed to register customer database entry.' });
      }
    } catch (error: any) {
      console.error(error);
      setFeedback({ type: 'error', message: error.message || 'An error occurred while adding the record.' });
    } finally {
      setLoading(false);
    }
  };


  const manualForm = (
    <div className="bg-card rounded-xl border border-line p-6">
      <h3 className="text-lg font-semibold text-ink mb-4 flex items-center gap-2">
        <User size={20} className="text-brand-500" />
        Add a guest by hand
      </h3>
      <p className="-mt-2 mb-4 text-sm text-ink-muted">Needs a name, check-out date, and an email or phone.</p>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor="manual-first-name" className="block text-sm font-medium text-ink mb-1">First name *</label>
            <input
              id="manual-first-name"
              type="text"
              value={formData.firstName}
              onChange={e => setFormData(prev => ({ ...prev, firstName: e.target.value }))}
              placeholder="John"
              className={fieldClass}
              disabled={!activeLocationId}
            />
          </div>
          <div>
            <label htmlFor="manual-last-name" className="block text-sm font-medium text-ink mb-1">Last name *</label>
            <input
              id="manual-last-name"
              type="text"
              value={formData.lastName}
              onChange={e => setFormData(prev => ({ ...prev, lastName: e.target.value }))}
              placeholder="Smith"
              className={fieldClass}
              disabled={!activeLocationId}
            />
          </div>
        </div>

        <div>
          <label htmlFor="manual-email" className="block text-sm font-medium text-ink mb-1 flex items-center gap-1.5">
            <Mail size={14} /> Email
          </label>
          <input
            id="manual-email"
            type="email"
            value={formData.email}
            onChange={e => { const email = e.target.value; setFormData(prev => ({ ...prev, email, source: looksLikeAirbnb(email) ? 'airbnb' : prev.source })); }}
            placeholder="guest@example.com"
            className={fieldClass}
            disabled={!activeLocationId}
          />
        </div>

        <div>
          <label htmlFor="manual-phone" className="block text-sm font-medium text-ink mb-1 flex items-center gap-1.5">
            <PhoneIcon size={14} /> Phone
          </label>
          <input
            id="manual-phone"
            type="tel"
            value={formData.phone}
            onChange={e => setFormData(prev => ({ ...prev, phone: e.target.value }))}
            placeholder={phoneExample(activeLocation?.timezone)}
            className={fieldClass}
            disabled={!activeLocationId}
          />
        </div>

        {/* In the order of a stay: check-in, then check-out. */}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor="manual-checkin" className="block text-sm font-medium text-ink mb-1 flex items-center gap-1.5">
              <Calendar size={14} /> Check-in date
            </label>
            <input
              id="manual-checkin"
              type="date"
              value={formData.checkinDate}
              onChange={e => setFormData(prev => ({ ...prev, checkinDate: e.target.value }))}
              className={fieldClass}
              disabled={!activeLocationId}
            />
            {missesCheckins
              ? <p className="mt-1 text-xs font-medium text-caution">Without a check-in date, this guest gets no check-ins.</p>
              : !formData.checkinDate && <p className="mt-1 text-xs text-ink-faint">Optional</p>}
            {arrivedAlready && <p className="mt-1 text-xs text-ink-muted">This guest has already arrived, so they won’t get a check-in. They still get the after-checkout messages.</p>}
            {formData.checkinDate && <label className="mt-2 block text-sm">Expected arrival (optional)
              <input type="time" className="ml-2 rounded border border-line bg-card text-ink p-2" value={formData.expectedArrival}
                onChange={e => setFormData(prev => ({ ...prev, expectedArrival: e.target.value }))} /></label>}
          </div>
          <div>
            <label htmlFor="manual-checkout" className="block text-sm font-medium text-ink mb-1 flex items-center gap-1.5">
              <Calendar size={14} /> Check-out date *
            </label>
            <input
              id="manual-checkout"
              type="date"
              value={formData.checkoutDate}
              onChange={e => setFormData(prev => ({ ...prev, checkoutDate: e.target.value }))}
              className={fieldClass}
              disabled={!activeLocationId}
            />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-ink mb-1 flex items-center gap-1.5">
            <Building2 size={14} /> Reservation source
          </label>
          <select
            aria-label="Reservation source"
            value={formData.source}
            onChange={e => setFormData(prev => ({ ...prev, source: e.target.value as ReservationSource }))}
            className={fieldClass}
            disabled={!activeLocationId}
          >
            <option value="" disabled>Choose where they booked</option>
            {RESERVATION_SOURCES.map(s => (
              <option key={s.value} value={s.value}>{s.label}</option>
            ))}
          </select>
          {looksLikeAirbnb(formData.email)
            ? <p className="mt-1 text-xs text-ink-muted">That’s an Airbnb email address, so this is an Airbnb stay. {AIRBNB_KEPT}</p>
            : isAirbnbStay(formData.source) && <p className="mt-1 text-xs text-ink-muted">{AIRBNB_KEPT}</p>}
        </div>

        <button
          type="submit"
          disabled={loading || !activeLocationId}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-brand-600 rounded-lg hover:bg-brand-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          {loading ? (
            <>
              <RefreshCw size={16} className="animate-spin" />
              Adding...
            </>
          ) : (
            <>
              <UserPlus size={16} />
              Add guest
            </>
          )}
        </button>
      </form>
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-[28px] font-semibold tracking-tight text-ink">Add guests</h1>
        <p className="text-sm text-ink-muted mt-1">
          Add each booking before the guest arrives. ReviewSail sends every message after that.
        </p>
      </div>

      {/* Until the host says where guests book, the page shows every way. */}
      {isAdmin(role) && activeLocation && !sites && (
        <p className="text-sm text-ink-muted">
          Tell us{' '}
          <Link to="/settings?tab=locations" className="font-medium text-brand-700 hover:underline">where your guests book</Link>,
          {' '}and this page shows only what you need.
        </p>
      )}

      {/* Location warning */}
      {!activeLocationId && (
        <div className="flex items-center gap-3 p-4 rounded-lg bg-caution-soft border border-caution/20 text-caution text-sm">
          <AlertTriangle size={18} />
          <span>Please select a property location from the dropdown in the header before importing guests.</span>
        </div>
      )}

      <section aria-labelledby={paths.length > 1 ? 'booking-path-title' : undefined} className="space-y-4">
        {paths.length > 1 && <>
        <h2 id="booking-path-title" className="text-base font-semibold text-ink">Where did the guest book?</h2>
        <div role="tablist" aria-labelledby="booking-path-title" className="grid max-w-md grid-cols-2 gap-2">
          {paths.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={path === key}
              onClick={() => choosePath(key)}
              className={cn(
                'flex min-h-11 items-center justify-center gap-2 rounded-xl border px-2 py-2 text-center text-sm font-medium transition-colors',
                path === key ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-line bg-card text-ink-muted hover:text-ink'
              )}
            >
              <Icon className="h-4 w-4 shrink-0 max-sm:hidden" aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </div>
        </>}

        {path === 'direct' && (
          <div role={paths.length > 1 ? 'tabpanel' : undefined} aria-label="Direct" className="space-y-4">
            <p className="text-sm text-ink-muted">Booked on your website, by phone or in person. Send them the guest details link to fill in, or add them yourself.</p>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
              {/* Direct-booking guests add their own stay through this link. */}
              {activeLocationId && <GuestLinkCard code={activeLocation?.guestLinkCode}
                onReset={() => resetGuestLink(activeLocationId)} />}
              {manualForm}
            </div>
          </div>
        )}

        {path === 'booking' && (
          <div role={paths.length > 1 ? 'tabpanel' : undefined} aria-label={upload.label} className="space-y-4">
            <p className="text-sm text-ink-muted">{upload.intro}</p>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
              <CsvImportWizard actions={<>
                <button
                  type="button"
                  onClick={() => { setOpenSection(takesSite(sites, 'booking_com') ? 'booking' : 'expedia'); setIsGuideOpen(true); }}
                  className="inline-flex items-center gap-2 px-3 py-1.5 text-sm font-medium text-brand-600 bg-brand-50 rounded-lg hover:bg-brand-100 transition-colors pointer-coarse:min-h-11"
                >
                  <BookOpen size={15} />
                  How to download your list
                </button>
                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  className="inline-flex items-center gap-2 px-3 py-1.5 text-sm font-medium text-ink border border-line rounded-lg hover:bg-canvas transition-colors pointer-coarse:min-h-11"
                >
                  <Download size={15} />
                  Download template
                </button>
              </>} />
              {manualForm}
            </div>
          </div>
        )}

        {/* A host whose guests all book on Airbnb: ReviewSail never messages
            them (lib/airbnb), so there is no booking to add. */}
        {!path && (
          <div className="rounded-xl border border-line bg-card px-6 py-5 space-y-2 text-sm text-ink-muted">
            <p>ReviewSail doesn’t message Airbnb guests, so there’s nothing to add here. Your guest help poster works for every guest.</p>
            {isAdmin(role) && (
              <p>
                Guests book another way too?{' '}
                <Link to="/settings?tab=locations" className="font-medium text-brand-700 hover:underline">Change where your guests book</Link>.
              </p>
            )}
          </div>
        )}
      </section>

      {/* Feedback banner */}
      {feedback && (
        <div className={`p-4 rounded-lg text-sm flex items-start gap-3 ${
          feedback.type === 'success' ? 'bg-positive-soft text-positive border border-positive/20' : 'bg-critical-soft text-critical border border-critical/20'
        }`}>
          {feedback.type === 'success' ? <CheckCircle size={18} className="mt-0.5 shrink-0" /> : <AlertCircle size={18} className="mt-0.5 shrink-0" />}
          <span>{feedback.message}</span>
          <button onClick={() => setFeedback(null)} className="ml-auto shrink-0 hover:opacity-70 pointer-coarse:-m-3.5 pointer-coarse:p-3.5" aria-label="Dismiss">
            <X size={16} />
          </button>
        </div>
      )}

      {/* The printed help code used to sit on this page. It isn't a way to add
          a guest, so it lives in Settings, with how guests reach the host; this
          line is for hosts who look for it here. Staff can't open Settings, so
          they keep it here, folded away. */}
      {isAdmin(role) ? (
        <p className="text-sm text-ink-muted">
          Looking for the QR code guests scan at the property? Your{' '}
          <Link to="/settings?tab=locations" className="font-medium text-brand-700 hover:underline">guest help page</Link>{' '}
          is in Settings, under How guests reach you.
        </p>
      ) : activeLocationId && (
        <details className="rounded-xl border border-line bg-card px-6 py-4">
          <summary className="cursor-pointer text-sm font-semibold text-ink pointer-coarse:py-3">QR code guests scan at the property</summary>
          <div className="mt-3">
            <PropertyQrCard locationId={activeLocationId} locationName={activeLocation?.name || ''}
              publicHelpSlug={activeLocation?.publicHelpSlug} headingLevel="h4" takesAirbnb={takesSite(sites, 'airbnb')} />
          </div>
        </details>
      )}

      {/* Guide Modal */}
      {isGuideOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={() => setIsGuideOpen(false)}>
          <div
            className="bg-card rounded-2xl shadow-xl max-w-2xl w-full mx-4 max-h-[80vh] overflow-y-auto"
            onClick={e => e.stopPropagation()}
          >
            <div className="sticky top-0 bg-card border-b border-line px-6 py-4 flex items-center justify-between rounded-t-2xl">
              <h3 className="text-lg font-semibold text-ink flex items-center gap-2">
                <BookOpen size={20} className="text-brand-500" />
                How to download your list
              </h3>
              <button onClick={() => setIsGuideOpen(false)} className="p-1 hover:bg-muted rounded-lg transition-colors pointer-coarse:min-h-11 pointer-coarse:min-w-11">
                <X size={20} />
              </button>
            </div>

            <div className="px-6 py-4 space-y-4">
              <p className="text-sm text-ink-muted">
                Upload the Excel or CSV file your booking site gives you. We recognise downloads from the major booking platforms and
                match their columns automatically — but every match is only a suggestion, and you can correct any of
                them in the import step before anything is saved.
              </p>
              <button
                onClick={handleDownloadTemplate}
                className="inline-flex items-center gap-2 text-sm font-medium text-brand-600 hover:text-brand-700 pointer-coarse:min-h-11"
              >
                <Download size={15} />
                Download a blank template with example rows
              </button>
              <p className="text-sm text-ink-muted">
                You'll need a <strong>name</strong> column, a <strong>check-out date</strong>, and at least one way to
                reach the guest (<strong>email</strong> or <strong>phone</strong>). A <strong>check-in date</strong> is
                needed for check-ins.
              </p>

              {/* Booking.com */}
              {takesSite(sites, 'booking_com') && (
              <div className="border border-line rounded-lg overflow-hidden">
                <button
                  onClick={() => toggleSection('booking')}
                  className="w-full flex items-center justify-between px-4 py-3 bg-canvas hover:bg-muted transition-colors"
                >
                  <span className="font-medium text-sm text-ink">From Booking.com</span>
                  {openSection === 'booking' ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </button>
                {openSection === 'booking' && (
                  <div className="px-4 py-3 space-y-2 text-sm text-ink-muted">
                    <ol className="list-decimal space-y-1 pl-5">
                      <li>In your Booking.com extranet, open <strong>Reservations</strong>.</li>
                      <li>Choose the dates of your upcoming stays, then <strong>Show</strong> and <strong>Download</strong>.</li>
                      <li>Upload the Excel file here as it is.</li>
                    </ol>
                    <p>If the list has no guest emails, open each booking in the extranet, copy the guest’s email, and add them by hand on this page. The forwarding address Booking.com gives you works fine.</p>
                  </div>
                )}
              </div>
              )}

              {/* Expedia */}
              {takesSite(sites, 'other') && (
              <div className="border border-line rounded-lg overflow-hidden">
                <button
                  onClick={() => toggleSection('expedia')}
                  className="w-full flex items-center justify-between px-4 py-3 bg-canvas hover:bg-muted transition-colors"
                >
                  <span className="font-medium text-sm text-ink">Expedia / VRBO Export</span>
                  {openSection === 'expedia' ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </button>
                {openSection === 'expedia' && (
                  <div className="px-4 py-3 space-y-2 text-sm text-ink-muted">
                    <p>Export your reservations from Expedia or VRBO as CSV and upload directly.</p>
                    <p className="text-xs text-ink-faint">Supported columns: First Name, Last Name, Email, Phone, Departure Date, Arrival Date</p>
                  </div>
                )}
              </div>
              )}

              {/* Custom format */}
              <div className="border border-line rounded-lg p-4 bg-canvas">
                <h4 className="font-medium text-sm text-ink mb-2">Custom CSV Format</h4>
                <p className="text-xs text-ink-muted mb-2">
                  For custom files, use any of these column header names (case-insensitive):
                </p>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="font-medium text-ink">First Name:</span>
                    <span className="text-ink-muted ml-1">firstname, first name, guest name</span>
                  </div>
                  <div>
                    <span className="font-medium text-ink">Last Name:</span>
                    <span className="text-ink-muted ml-1">lastname, last name</span>
                  </div>
                  <div>
                    <span className="font-medium text-ink">Email:</span>
                    <span className="text-ink-muted ml-1">email, email address, e-mail</span>
                  </div>
                  <div>
                    <span className="font-medium text-ink">Phone:</span>
                    <span className="text-ink-muted ml-1">phone, phone number, mobile, tel</span>
                  </div>
                  <div>
                    <span className="font-medium text-ink">Check-out:</span>
                    <span className="text-ink-muted ml-1">checkout, departure, end date</span>
                  </div>
                  <div>
                    <span className="font-medium text-ink">Check-in:</span>
                    <span className="text-ink-muted ml-1">checkin, arrival, start date</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="border-t border-line px-6 py-4 flex justify-end">
              <button
                onClick={() => setIsGuideOpen(false)}
                className="px-4 py-2 text-sm font-medium text-white bg-brand-600 rounded-lg hover:bg-brand-700 transition-colors"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
