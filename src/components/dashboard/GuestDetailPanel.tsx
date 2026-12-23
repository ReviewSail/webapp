import { useEffect, useRef, useState, type FormEvent } from 'react';
import { format } from 'date-fns';
import { X, Mail, MailX, Phone, Calendar, Clock, RefreshCw, Send, MousePointerClick, BedDouble, Pencil, Ban, Trash2, RotateCcw } from 'lucide-react';
import { messageEventLabel } from '../../lib/guestStatus';
import { ReviewRequest, Order, Customer, MessageEvent, canResendRequest } from '../../context/ReviewSailContext';
import { encodeShortId } from '../../lib/shortLink';
import { formatStayDate, stayDateInput } from '../../lib/stayDates';
import { RESERVATION_SOURCES, type ReservationSource } from '../../lib/csvImport';
import { guestFormError, type GuestFormValues } from '../../lib/guestForm';
import { AIRBNB_KEPT, isAirbnbStay, looksLikeAirbnb } from '../../lib/airbnb';
import { StatusBadge } from '../ui/StatusBadge';
import { Button } from '../ui/Button';
import { WhatsAppLink } from '../WhatsAppLink';

/** Fixing, cancelling and deleting a stay. Left out where the panel only shows one. */
export interface GuestStayActions {
  onSave: (values: GuestFormValues) => Promise<void>;
  onSetCancelled: (cancelled: boolean) => Promise<void>;
  /** Administrators only. */
  onDelete?: () => Promise<void>;
  /** How many other stays this guest has; deleting this one keeps them. */
  otherStays: number;
  /** The guest wrote to the host about this stay; deleting it leaves that in the inbox. */
  hasNotes: boolean;
}

interface GuestDetailPanelProps {
  request: ReviewRequest | null;
  order: Order | null;
  customer: Customer | null;
  events: MessageEvent[];
  onClose: () => void;
  onResend: (requestId: string) => Promise<boolean>;
  actions?: GuestStayActions;
}

type Mode = 'view' | 'edit' | 'cancel' | 'delete';

const SOURCE_LABELS: Record<string, string> = Object.fromEntries(RESERVATION_SOURCES.map(source => [source.value, source.label]));
const isSource = (value?: string | null): value is ReservationSource => !!value && value in SOURCE_LABELS;
const fieldClass = 'w-full rounded-xl border border-line bg-card px-3 py-2.5 text-base text-ink shadow-sm focus:border-brand-500 focus:ring-brand-500 sm:text-sm';
const labelClass = 'mb-1 block text-sm font-medium text-ink';

export function GuestDetailPanel({ request, order, customer, events, onClose, onResend, actions }: GuestDetailPanelProps) {
  const [sending, setSending] = useState(false);
  const [resendSuccess, setResendSuccess] = useState(false);
  const [mode, setMode] = useState<Mode>('view');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [values, setValues] = useState<GuestFormValues | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const changeMode = (next: Mode) => {
    setError('');
    setMode(next);
  };

  // The drawer had no keyboard exit at all — once open, the close button was
  // the only way out. While editing or confirming, Escape steps back instead,
  // so a stray key press doesn't throw away what was typed.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || busy) return;
      if (mode === 'view') onClose();
      else changeMode('view');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, mode, busy]);

  useEffect(() => { heading.current?.focus(); }, [mode]);

  if (!request || !order || !customer) return null;

  const cancelled = order.status === 'cancelled';
  // A help-page guest was never messaged and left no contact details: there is
  // nothing to fix or cancel, only to delete.
  const fromHelpPage = request.origin === 'qr';
  // A help-page guest who gave no name is saved as "Guest", which reads as a name in a sentence.
  const typedName = `${customer.firstName ?? ''} ${customer.lastName ?? ''}`.trim();
  const name = typedName && !(fromHelpPage && typedName === 'Guest') ? typedName : 'this guest';
  const alreadyMessaged = !!request.sentAt || events.length > 0;

  const handleResend = async () => {
    setSending(true);
    const ok = await onResend(request.id);
    if (ok) {
      setResendSuccess(true);
      setTimeout(() => setResendSuccess(false), 3000);
    }
    setSending(false);
  };

  const startEditing = () => {
    setValues({
      firstName: customer.firstName ?? '',
      lastName: customer.lastName ?? '',
      email: customer.email ?? '',
      phone: customer.phone ?? '',
      checkinDate: stayDateInput(order.checkinDate),
      expectedArrival: order.expectedArrival ?? '',
      checkoutDate: stayDateInput(order.checkoutDate),
      source: isSource(order.source) ? order.source : '',
    });
    changeMode('edit');
  };

  // Every action reports its own failure here and leaves the panel as it was.
  const run = async (action: () => Promise<void>, after: Mode) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
      setMode(after);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'That didn’t work. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!values || !actions) return;
    const problem = guestFormError(values);
    if (problem) { setError(problem); return; }
    void run(() => actions.onSave(values), 'view');
  };

  const set = (field: keyof GuestFormValues) => (event: { target: { value: string } }) => {
    const value = event.target.value;
    setValues(prev => {
      if (!prev) return prev;
      const next = { ...prev, [field]: value };
      // The same rule as Add guests: an Airbnb relay address means an Airbnb stay.
      if (field === 'email' && looksLikeAirbnb(value)) next.source = 'airbnb';
      return next;
    });
  };

  const errorLine = error && <p role="alert" className="rounded-lg bg-critical-soft p-3 text-sm text-critical">{error}</p>;

  const editForm = values && (
    <form onSubmit={save} className="space-y-4" aria-busy={busy} noValidate>
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        <legend className="sr-only">Guest and stay details</legend>
        <div className="grid grid-cols-2 gap-3">
          <div><label htmlFor="edit-first-name" className={labelClass}>First name</label>
            <input id="edit-first-name" className={fieldClass} value={values.firstName} onChange={set('firstName')} autoComplete="off" /></div>
          <div><label htmlFor="edit-last-name" className={labelClass}>Last name</label>
            <input id="edit-last-name" className={fieldClass} value={values.lastName} onChange={set('lastName')} autoComplete="off" /></div>
        </div>
        <div><label htmlFor="edit-email" className={labelClass}>Email</label>
          <input id="edit-email" type="email" className={fieldClass} value={values.email} onChange={set('email')} autoComplete="off" /></div>
        <div><label htmlFor="edit-phone" className={labelClass}>Phone</label>
          <input id="edit-phone" type="tel" className={fieldClass} value={values.phone} onChange={set('phone')} autoComplete="off" /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><label htmlFor="edit-checkin" className={labelClass}>Check-in date</label>
            <input id="edit-checkin" type="date" className={fieldClass} value={values.checkinDate} onChange={set('checkinDate')}
              aria-describedby="edit-checkin-note" />
            <p id="edit-checkin-note" className="mt-1 text-xs text-ink-muted">Needed for check-ins during the stay.</p></div>
          <div><label htmlFor="edit-checkout" className={labelClass}>Check-out date</label>
            <input id="edit-checkout" type="date" className={fieldClass} value={values.checkoutDate} onChange={set('checkoutDate')} /></div>
        </div>
        {values.checkinDate && <div><label htmlFor="edit-arrival" className={labelClass}>Expected arrival (optional)</label>
          <input id="edit-arrival" type="time" className={fieldClass} value={values.expectedArrival} onChange={set('expectedArrival')} /></div>}
        <div><label htmlFor="edit-source" className={labelClass}>Where they booked</label>
          <select id="edit-source" className={fieldClass} value={values.source} onChange={set('source')}>
            <option value="" disabled>Choose where they booked</option>
            {RESERVATION_SOURCES.map(source => <option key={source.value} value={source.value}>{source.label}</option>)}
          </select>
          {isAirbnbStay(values.source) && <p className="mt-1 text-xs text-ink-muted">{AIRBNB_KEPT}</p>}
        </div>
        {alreadyMessaged && <p className="text-sm text-ink-muted">{request.status === 'sent' && canResendRequest(request.status, order.source)
          ? 'To send the invite to a new email or phone, save it, then choose Resend Invite.'
          : 'Messages already sent aren’t sent again to a new email or phone.'}</p>}
        {errorLine}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" loading={busy}>Save changes</Button>
          <Button type="button" variant="ghost" onClick={() => changeMode('view')}>Discard</Button>
        </div>
      </fieldset>
    </form>
  );

  const confirmCancel = actions && (
    <div className="space-y-4 rounded-xl border border-line bg-canvas p-4">
      <p className="text-sm text-ink">ReviewSail won’t send {name} anything more about this stay. You can restore it later.</p>
      {errorLine}
      <div className="flex flex-wrap gap-3">
        <Button icon={Ban} loading={busy} onClick={() => void run(() => actions.onSetCancelled(true), 'view')}>Cancel stay</Button>
        <Button variant="ghost" disabled={busy} onClick={() => changeMode('view')}>Keep stay</Button>
      </div>
    </div>
  );

  const confirmDelete = actions?.onDelete && (
    <div className="space-y-4 rounded-xl border border-critical/30 bg-critical-soft/40 p-4">
      <p className="text-sm text-ink">
        {actions.otherStays > 0
          ? `This removes this stay and its message history. ${name}’s other ${actions.otherStays === 1 ? 'stay is' : `${actions.otherStays} stays are`} kept.`
          : `This removes ${name}’s details, this stay and its message history from ReviewSail.`}
        {' '}It can’t be undone.
      </p>
      {actions.hasNotes && <p className="text-sm text-ink-muted">What they wrote to you stays in your inbox.</p>}
      {errorLine}
      <div className="flex flex-wrap gap-3">
        {/* The panel closes once the guest is gone; the page says so. */}
        <Button variant="danger" icon={Trash2} loading={busy} onClick={() => void run(actions.onDelete!, 'view')}>Delete</Button>
        <Button variant="ghost" disabled={busy} onClick={() => changeMode('view')}>Keep</Button>
      </div>
    </div>
  );

  const title = mode === 'edit' ? `Edit ${name}` : mode === 'cancel' ? 'Cancel this stay?' : mode === 'delete' ? `Delete ${name}?` : 'Guest Details';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Guest details"
      className="fixed inset-y-0 right-0 w-full max-w-sm bg-card border-l border-line shadow-xl z-50 overflow-y-auto animate-slide-in"
    >
      <div className="p-6">
        {mode === 'view' && !cancelled && encodeShortId(request.id) && <a className="mb-3 inline-flex min-h-11 items-center font-medium text-brand-700 underline" target="_blank" rel="noreferrer" href={'/help/stay/'+encodeShortId(request.id)}>Guest’s stay help link</a>}
        <div className="flex items-center justify-between mb-6">
          <h3 ref={heading} tabIndex={-1} className="text-lg font-bold text-ink focus:outline-none">{title}</h3>
          <button
            onClick={onClose}
            disabled={busy}
            className="p-1.5 hover:bg-muted rounded-lg transition-colors pointer-coarse:min-h-11 pointer-coarse:min-w-11"
            aria-label="Close guest details"
          >
            <X className="h-5 w-5 text-ink-faint" />
          </button>
        </div>

        {mode === 'edit' ? editForm : mode === 'cancel' ? confirmCancel : mode === 'delete' ? confirmDelete : <>
        {cancelled
          ? <div className="mb-6 space-y-3 rounded-xl border border-line bg-canvas p-4">
              <p className="text-sm font-medium text-ink">Stay cancelled</p>
              <p className="text-sm text-ink-muted">ReviewSail sends this guest nothing more about this stay.</p>
              {actions && <Button variant="secondary" icon={RotateCcw} loading={busy} onClick={() => void run(() => actions.onSetCancelled(false), 'view')}>Restore stay</Button>}
              {errorLine}
            </div>
          : <StatusBadge status={request.status} variant="detailed" className="mb-6" />}

        {/* Guest Info */}
        <div className="space-y-4 bg-canvas rounded-xl p-4 border border-line mb-6">
          <h4 className="text-xs font-bold text-ink-muted uppercase tracking-wider">Guest Information</h4>

          <div className="flex items-center space-x-3">
            <div className="h-10 w-10 rounded-full bg-brand-100 text-brand-700 font-bold text-sm flex items-center justify-center">
              {customer.firstName?.[0]}{customer.lastName?.[0]}
            </div>
            <div>
              <p className="text-sm font-semibold text-ink">{customer.firstName} {customer.lastName}</p>
            </div>
          </div>

          {customer.email && (
            <div className="flex items-center space-x-2.5 text-sm text-ink-muted">
              <Mail className="h-4 w-4 text-ink-faint" />
              <span>{customer.email}</span>
            </div>
          )}

          {customer.phone && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-muted">
              <a href={'tel:' + customer.phone} className="inline-flex min-h-11 items-center gap-2 hover:text-brand-700">
                <Phone className="h-4 w-4 text-ink-faint" /><span>{customer.phone}</span>
              </a>
              <WhatsAppLink phone={customer.phone} />
            </div>
          )}

          {!customer.email && !customer.phone && !fromHelpPage && (
            <p className="text-sm text-caution">No email or phone, so nothing can be sent.{actions ? ' Use Edit to add one.' : ''}</p>
          )}
        </div>

        {/* Order & Request Info */}
        <div className="space-y-4 bg-canvas rounded-xl p-4 border border-line mb-6">
          <h4 className="text-xs font-bold text-ink-muted uppercase tracking-wider">Request Timeline</h4>

          {order.checkinDate && <div className="flex items-center space-x-2.5 text-sm text-ink-muted">
            <Calendar className="h-4 w-4 text-ink-faint" />
            <span>Check-in: {formatStayDate(order.checkinDate)}</span>
          </div>}

          <div className="flex items-center space-x-2.5 text-sm text-ink-muted">
            <Calendar className="h-4 w-4 text-ink-faint" />
            <span>Checkout: {formatStayDate(order.checkoutDate)}</span>
          </div>

          {order.expectedArrival && <p className="text-sm text-ink-muted">Expected arrival · {order.expectedArrival} property time</p>}

          {!fromHelpPage && isSource(order.source) && <p className="text-sm text-ink-muted">Booked through {SOURCE_LABELS[order.source]}</p>}

          {request.sentAt ? (
            <div className="flex items-center space-x-2.5 text-sm text-ink-muted">
              <Send className="h-4 w-4 text-ink-faint" />
              <span>Invite sent: {format(new Date(request.sentAt), 'MMM d, yyyy h:mm a')}</span>
            </div>
          ) : (
            <div className="flex items-center space-x-2.5 text-sm text-ink-muted">
              <Clock className="h-4 w-4 text-ink-faint" />
              <span>Not yet sent</span>
            </div>
          )}

          {request.createdAt && (
            <div className="flex items-center space-x-2.5 text-sm text-ink-muted">
              <Clock className="h-4 w-4 text-ink-faint" />
              <span>Created: {format(new Date(request.createdAt), 'MMM d, yyyy')}</span>
            </div>
          )}
        </div>

        {/* Events Log */}
        {events.length > 0 && (
          <div className="space-y-3 bg-canvas rounded-xl p-4 border border-line mb-6">
            <h4 className="text-xs font-bold text-ink-muted uppercase tracking-wider">Message Events</h4>
            {events.map((evt) => {
              const isMidstay = evt.eventType === 'midstay_checkin';
              const bounced = evt.eventType === 'bounced';
              return (
                <div key={evt.id} className="flex items-center space-x-2.5 text-sm text-ink-muted">
                  {isMidstay ? (
                    <BedDouble className="h-4 w-4 text-brand-500" />
                  ) : bounced ? (
                    <MailX className="h-4 w-4 text-caution" />
                  ) : (
                    <MousePointerClick className="h-4 w-4 text-ink-faint" />
                  )}
                  <span className={isMidstay ? 'text-brand-700 font-medium' : bounced ? 'text-caution font-medium' : undefined}>
                    {messageEventLabel(evt.eventType)}
                  </span>
                  <span className="text-ink-faint text-xs">{format(new Date(evt.createdAt), 'MMM d, h:mm a')}</span>
                </div>
              );
            })}
          </div>
        )}

        {/* Pending requests need their first manual send; use the same eligibility
            policy as the dashboard so opted-out/responded requests stay blocked.
            A cancelled stay gets nothing, which the sender enforces too. */}
        {!cancelled && canResendRequest(request.status, order.source) && (
          <button
            onClick={handleResend}
            disabled={sending || resendSuccess}
            className="w-full bg-brand-600 text-white font-semibold py-2.5 px-4 rounded-xl hover:bg-brand-700 transition-colors disabled:opacity-50 flex items-center justify-center space-x-2"
          >
            {sending ? (
              <><RefreshCw className="h-4 w-4 animate-spin" /><span>Sending…</span></>
            ) : resendSuccess ? (
              <span>✓ Accepted</span>
            ) : (
              <>
                <RefreshCw className="h-4 w-4" />
                <span>{request.status === 'pending' ? 'Send Invite' : 'Resend Invite'}</span>
              </>
            )}
          </button>
        )}

        {actions && <div className="mt-6 flex flex-wrap gap-x-2 gap-y-3 border-t border-line pt-5" role="group" aria-label="Change this stay">
          {!fromHelpPage && <Button variant="secondary" icon={Pencil} onClick={startEditing}>Edit</Button>}
          {!fromHelpPage && !cancelled && <Button variant="ghost" icon={Ban} onClick={() => changeMode('cancel')}>Cancel stay</Button>}
          {actions.onDelete && <Button variant="ghost" icon={Trash2} className="text-critical hover:text-critical" onClick={() => changeMode('delete')}>Delete</Button>}
        </div>}
        </>}
      </div>
    </div>
  );
}
