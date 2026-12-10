import { useState } from 'react';
import { useReviewSail } from '../context/ReviewSailContext';
import CsvImportWizard from '../components/import/CsvImportWizard';
import PropertyQrCard from '../components/import/PropertyQrCard';
import GuestLinkCard from '../components/import/GuestLinkCard';
import {
  CheckCircle,
  AlertTriangle,
  AlertCircle,
  Sparkles,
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
  Building2
} from 'lucide-react';
import {
  RESERVATION_SOURCES,
  buildTemplateCsv,
  downloadCsv,
  validateRow,
  type ReservationSource,
} from '../lib/csvImport';
import { localToday } from '../lib/stayDates';
import { propertyToday } from '../lib/timezones';
import { AIRBNB_NOTE, isAirbnbStay, looksLikeAirbnb } from '../lib/airbnb';
import { AirbnbFaq, AirbnbMessages } from '../components/airbnb/AirbnbMessages';

export default function SyncGuests() {
  const { addCustomer, addOrder, addReviewRequest, activeLocationId, locations, resetGuestLink } = useReviewSail();
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Modal & Accordion State
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const [openSection, setOpenSection] = useState<'booking' | 'airbnb' | 'expedia' | null>('booking');

  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    checkoutDate: localToday(),
    checkinDate: '', expectedArrival: '',
    // Chosen by the host every time: a guessed Direct is how Airbnb stays slip in.
    source: '' as ReservationSource | '',
  });
  // A stay that began before today misses its check-in; only worth saying when check-ins are on.
  const activeLocation = locations.find(location => location.id === activeLocationId);
  // Not on the old Day-N schedule, which doesn't look at when a booking was
  // added, and not for an Airbnb stay, which gets no messages at all.
  const arrivedAlready = !!formData.checkinDate && activeLocation?.midstayEnabled !== false
    && activeLocation?.checkinSchedule != null && !isAirbnbStay(formData.source)
    && formData.checkinDate < propertyToday(activeLocation?.timezone || 'UTC').slice(0, 10);

  const toggleSection = (section: 'booking' | 'airbnb' | 'expedia') => {
    setOpenSection(prev => prev === section ? null : section);
  };

  /**
   * Runs the same rules as the CSV importer rather than a second, weaker copy —
   * a guest added by hand shouldn't be able to slip past a check that the
   * bulk path enforces.
   */
  const validateForm = () => {
    const { issues } = validateRow({
      lineNumber: 0,
      firstName: formData.firstName.trim(),
      lastName: formData.lastName.trim(),
      email: formData.email.trim() || null,
      phone: formData.phone.trim() || null,
      checkoutDate: formData.checkoutDate || null,
      checkinDate: formData.checkinDate || null,
      source: formData.source || null,
      raw: {},
    });

    // The importer treats a missing surname as acceptable; this form asks for
    // both, so check them separately before falling through to shared rules.
    if (!formData.firstName.trim() || !formData.lastName.trim()) {
      setFeedback({ type: 'error', message: 'First and last name are both required.' });
      return false;
    }

    const blocker = issues.find(i => i.level === 'error');
    if (blocker) {
      setFeedback({ type: 'error', message: blocker.message });
      return false;
    }

    if (!formData.source) {
      setFeedback({ type: 'error', message: 'Choose where this guest booked.' });
      return false;
    }

    return true;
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
            checkoutDate: localToday(),
            checkinDate: '', expectedArrival: '',
            // Keep the source: an owner adding walk-ins is adding several.
            source: formData.source,
          });
          setFeedback({ type: 'success', message: `Successfully queued review request for ${customer.firstName} ${customer.lastName}!` });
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


  const locationName = locations.find(l => l.id === activeLocationId)?.name || '';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight text-ink">Add guests</h1>
          <p className="text-sm text-ink-muted mt-1">
            Add each booking before the guest arrives. ReviewSail sends every message after that.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleDownloadTemplate}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-ink border border-line rounded-lg hover:bg-canvas transition-colors"
          >
            <Download size={16} />
            Download Template
          </button>
          <button
            onClick={() => setIsGuideOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-brand-600 bg-brand-50 rounded-lg hover:bg-brand-100 transition-colors"
          >
            <BookOpen size={16} />
            How to download your list
          </button>
        </div>
      </div>

      {/* Location warning */}
      {!activeLocationId && (
        <div className="flex items-center gap-3 p-4 rounded-lg bg-caution-soft border border-caution/20 text-caution text-sm">
          <AlertTriangle size={18} />
          <span>Please select a property location from the dropdown in the header before importing guests.</span>
        </div>
      )}

      {/* Direct-booking guests add their own stay through this link. */}
      {activeLocationId && <GuestLinkCard code={locations.find(l => l.id === activeLocationId)?.guestLinkCode}
        onReset={() => resetGuestLink(activeLocationId)} />}

      {/* Above the import on purpose: for an Airbnb or Booking.com host this is
          the only route that actually reaches a guest, so it shouldn't be the
          thing they find after a failed CSV. */}
      <PropertyQrCard locationId={activeLocationId} locationName={locationName} publicHelpSlug={locations.find(l => l.id === activeLocationId)?.publicHelpSlug} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* CSV Upload */}
        <CsvImportWizard />

        {/* Manual Entry */}
        <div className="bg-card rounded-xl border border-line p-6">
          <h3 className="text-lg font-semibold text-ink mb-4 flex items-center gap-2">
            <User size={20} className="text-brand-500" />
            Add Guest Manually
          </h3>
          <p className="-mt-2 mb-4 text-sm text-ink-muted">Needs a name, check-out date, and an email or phone.</p>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-ink mb-1">First Name *</label>
                <input
                  type="text"
                  value={formData.firstName}
                  onChange={e => setFormData(prev => ({ ...prev, firstName: e.target.value }))}
                  placeholder="John"
                  className="w-full px-3 py-2 border border-line rounded-lg text-sm focus:ring-2 focus:ring-brand-500 focus:border-brand-500 outline-none transition-colors"
                  disabled={!activeLocationId}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-ink mb-1">Last Name *</label>
                <input
                  type="text"
                  value={formData.lastName}
                  onChange={e => setFormData(prev => ({ ...prev, lastName: e.target.value }))}
                  placeholder="Smith"
                  className="w-full px-3 py-2 border border-line rounded-lg text-sm focus:ring-2 focus:ring-brand-500 focus:border-brand-500 outline-none transition-colors"
                  disabled={!activeLocationId}
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-ink mb-1 flex items-center gap-1.5">
                <Mail size={14} /> Email
              </label>
              <input
                type="email"
                value={formData.email}
                onChange={e => { const email = e.target.value; setFormData(prev => ({ ...prev, email, source: looksLikeAirbnb(email) ? 'airbnb' : prev.source })); }}
                placeholder="guest@example.com"
                className="w-full px-3 py-2 border border-line rounded-lg text-sm focus:ring-2 focus:ring-brand-500 focus:border-brand-500 outline-none transition-colors"
                disabled={!activeLocationId}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-ink mb-1 flex items-center gap-1.5">
                <PhoneIcon size={14} /> Phone
              </label>
              <input
                type="tel"
                value={formData.phone}
                onChange={e => setFormData(prev => ({ ...prev, phone: e.target.value }))}
                placeholder="+1 555-0100"
                className="w-full px-3 py-2 border border-line rounded-lg text-sm focus:ring-2 focus:ring-brand-500 focus:border-brand-500 outline-none transition-colors"
                disabled={!activeLocationId}
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-ink mb-1 flex items-center gap-1.5">
                  <Calendar size={14} /> Check-out Date *
                </label>
                <input
                  type="date"
                  value={formData.checkoutDate}
                  onChange={e => setFormData(prev => ({ ...prev, checkoutDate: e.target.value }))}
                  className="w-full px-3 py-2 border border-line rounded-lg text-sm focus:ring-2 focus:ring-brand-500 focus:border-brand-500 outline-none transition-colors"
                  disabled={!activeLocationId}
                />
              </div>
              <div>
                <label htmlFor="manual-checkin" className="block text-sm font-medium text-ink mb-1 flex items-center gap-1.5">
                  <Calendar size={14} /> Check-in Date
                </label>
                <input
                  id="manual-checkin"
                  type="date"
                  value={formData.checkinDate}
                  onChange={e => setFormData(prev => ({ ...prev, checkinDate: e.target.value }))}
                  className="w-full px-3 py-2 border border-line rounded-lg text-sm focus:ring-2 focus:ring-brand-500 focus:border-brand-500 outline-none transition-colors"
                  disabled={!activeLocationId}
                />
                <p className="text-xs text-ink-faint mt-1">Optional · enables guest check-ins</p>
                {arrivedAlready && <p className="mt-1 text-xs text-ink-muted">This guest has already arrived, so they won’t get a check-in. They still get the after-checkout messages.</p>}
                {formData.checkinDate && <label className="mt-2 block text-sm">Expected arrival (optional)
                  <input type="time" className="ml-2 rounded border border-line bg-card p-2" value={formData.expectedArrival}
                    onChange={e => setFormData(prev => ({ ...prev, expectedArrival: e.target.value }))} /></label>}
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-ink mb-1 flex items-center gap-1.5">
                <Building2 size={14} /> Reservation Source
              </label>
              <select
                aria-label="Reservation Source"
                value={formData.source}
                onChange={e => setFormData(prev => ({ ...prev, source: e.target.value as ReservationSource }))}
                className="w-full px-3 py-2 border border-line rounded-lg text-sm bg-card focus:ring-2 focus:ring-brand-500 focus:border-brand-500 outline-none transition-colors"
                disabled={!activeLocationId}
              >
                <option value="" disabled>Choose where they booked</option>
                {RESERVATION_SOURCES.map(s => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
              {looksLikeAirbnb(formData.email) && <p className="mt-1 text-xs text-ink-muted">This is an Airbnb email address, so this stay is marked Airbnb.</p>}
              {isAirbnbStay(formData.source) && <p className="mt-1 text-xs text-ink-muted">{AIRBNB_NOTE} You don’t need to add Airbnb stays.</p>}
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
                  <Sparkles size={16} />
                  Add Guest & Queue Review
                </>
              )}
            </button>
          </form>
        </div>
      </div>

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

      {/* Airbnb guests are never messaged (lib/airbnb): what the host can do instead. */}
      <details className="rounded-xl border border-line bg-card px-6 py-4">
        <summary className="cursor-pointer text-sm font-semibold text-ink pointer-coarse:py-3">Airbnb guests</summary>
        <div className="mt-3 space-y-3 text-sm text-ink-muted">
          <p>{AIRBNB_NOTE} You don’t need to add Airbnb stays. Message those guests in Airbnb instead:</p>
          <AirbnbMessages locationName={activeLocation?.name || ''} />
          <AirbnbFaq />
        </div>
      </details>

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
                reach the guest (<strong>email</strong> or <strong>phone</strong>). Adding a <strong>check-in date</strong> is
                optional and enables mid-stay check-ins.
              </p>

              {/* Booking.com */}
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

              {/* Airbnb */}
              <div className="border border-line rounded-lg overflow-hidden">
                <button
                  onClick={() => toggleSection('airbnb')}
                  className="w-full flex items-center justify-between px-4 py-3 bg-canvas hover:bg-muted transition-colors"
                >
                  <span className="font-medium text-sm text-ink">From Airbnb</span>
                  {openSection === 'airbnb' ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </button>
                {openSection === 'airbnb' && (
                  <div className="px-4 py-3 space-y-2 text-sm text-ink-muted">
                    <p>{AIRBNB_NOTE} You don’t need to upload Airbnb stays. Ready-made messages to send in Airbnb are under <strong>Airbnb guests</strong> on this page.</p>
                  </div>
                )}
              </div>

              {/* Expedia */}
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
