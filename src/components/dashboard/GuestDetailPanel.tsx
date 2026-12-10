import { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { X, Mail, MailX, Phone, Calendar, Clock, RefreshCw, Send, MousePointerClick, BedDouble } from 'lucide-react';
import { messageEventLabel } from '../../lib/guestStatus';
import { ReviewRequest, Order, Customer, MessageEvent, canResendRequest } from '../../context/ReviewSailContext';
import { encodeShortId } from '../../lib/shortLink';
import { formatStayDate } from '../../lib/stayDates';
import { StatusBadge } from '../ui/StatusBadge';
import { WhatsAppLink } from '../WhatsAppLink';

interface GuestDetailPanelProps {
  request: ReviewRequest | null;
  order: Order | null;
  customer: Customer | null;
  events: MessageEvent[];
  onClose: () => void;
  onResend: (requestId: string) => Promise<boolean>;
}

export function GuestDetailPanel({ request, order, customer, events, onClose, onResend }: GuestDetailPanelProps) {
  const [sending, setSending] = useState(false);
  const [resendSuccess, setResendSuccess] = useState(false);

  // The drawer had no keyboard exit at all — once open, the close button was
  // the only way out.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  if (!request || !order || !customer) return null;

  const handleResend = async () => {
    setSending(true);
    const ok = await onResend(request.id);
    if (ok) {
      setResendSuccess(true);
      setTimeout(() => setResendSuccess(false), 3000);
    }
    setSending(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Guest details"
      className="fixed inset-y-0 right-0 w-full max-w-sm bg-card border-l border-line shadow-xl z-50 overflow-y-auto animate-slide-in"
    >
      <div className="p-6">
        {encodeShortId(request.id) && <a className="mb-3 inline-flex min-h-11 items-center font-medium text-brand-700 underline" target="_blank" rel="noreferrer" href={'/help/stay/'+encodeShortId(request.id)}>Guest’s stay help link</a>}
        <div className="flex items-center justify-between mb-6">
          <h3 className="text-lg font-bold text-ink">Guest Details</h3>
          <button
            onClick={onClose}
            className="p-1.5 hover:bg-muted rounded-lg transition-colors pointer-coarse:min-h-11 pointer-coarse:min-w-11"
            aria-label="Close guest details"
          >
            <X className="h-5 w-5 text-ink-faint" />
          </button>
        </div>

        <StatusBadge status={request.status} variant="detailed" className="mb-6" />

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
        </div>

        {/* Order & Request Info */}
        <div className="space-y-4 bg-canvas rounded-xl p-4 border border-line mb-6">
          <h4 className="text-xs font-bold text-ink-muted uppercase tracking-wider">Request Timeline</h4>

          <div className="flex items-center space-x-2.5 text-sm text-ink-muted">
            <Calendar className="h-4 w-4 text-ink-faint" />
            <span>Checkout: {formatStayDate(order.checkoutDate)}</span>
          </div>

          {order.expectedArrival && <p className="text-sm text-ink-muted">Expected arrival · {order.expectedArrival} property time</p>}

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
            policy as the dashboard so opted-out/responded requests stay blocked. */}
        {canResendRequest(request.status, order.source) && (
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
      </div>
    </div>
  );
}
