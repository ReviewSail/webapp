import { useSearchParams } from 'react-router-dom';
import { PageHeader } from '../components/ui/PageHeader';
import { PrivateFeedbackInbox } from '../components/dashboard/PrivateFeedbackInbox';
import { useReviewSail } from '../context/ReviewSailContext';
import type { InboxRow } from '../lib/inboxFeed';
import { guestDisplayName } from '../lib/guestStatus';

/**
 * One inbox for everything guests send privately: help requests and private
 * notes used to sit in two lists here, with alert settings between them. The
 * alert settings now live in Settings → Emails to you.
 */
export default function Inbox() {
  const [params] = useSearchParams();
  const { activeLocationId, locations, reviewRequests, orders, customers } = useReviewSail();
  const timezone = locations.find(location => location.id === activeLocationId)?.timezone || undefined;
  // A guest who asked for help may have left no email on the form; reach them
  // through the booking's contact details instead.
  const contactFor = (row: InboxRow) => {
    if (row.guestEmail) return row.guestEmail;
    const request = reviewRequests.find(item => item.id === row.requestId);
    const order = request && orders.find(item => item.id === request.orderId);
    const customer = order && customers.find(item => item.id === order.customerId);
    return customer?.email || customer?.phone || null;
  };
  // Help-page guests often leave no name; call them what the guest list does.
  const nameFor = (row: InboxRow) => {
    const origin = reviewRequests.find(item => item.id === row.requestId)?.origin;
    const name = row.guestName === 'Anonymous' ? '' : row.guestName;
    return guestDisplayName({ firstName: name, lastName: '' }, origin);
  };
  return (
    <div className="space-y-6">
      <PageHeader title="Guest feedback" description="Messages guests sent you privately." />
      <PrivateFeedbackInbox locationId={activeLocationId} timezone={timezone} contactFor={contactFor} nameFor={nameFor} focusId={params.get('issue')} />
    </div>
  );
}
