import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useReviewSail } from '../context/ReviewSailContext';
import { Search, User, Mail, Phone, Eye, FileUp } from 'lucide-react';
import { GuestDetailPanel } from '../components/dashboard/GuestDetailPanel';
import { PageHeader } from '../components/ui/PageHeader';
import { EmptyState } from '../components/ui/EmptyState';
import { Button } from '../components/ui/Button';
import { formatInviteTime } from '../lib/timezones';
import { guestDisplayName, guestStatus } from '../lib/guestStatus';
import { isAirbnbStay } from '../lib/airbnb';
import { GuestStatusPill } from '../components/ui/GuestStatusPill';
import { useToast } from '../components/ui/Toast';
import { WhatsAppLink } from '../components/WhatsAppLink';
import { useAuth } from '../context/AuthContext';
import { isAdmin } from '../lib/roles';

const SEARCH_FROM = 8;

export default function Guests() {
  const { toast } = useToast();
  const { customers, reviewRequests, orders, messageEvents, feedbacks, triggerSingleResend, activeLocationId, locations,
    updateGuestStay, setStayCancelled, deleteGuestStay } = useReviewSail();
  const { role } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const contactFilter = searchParams.get('filter') === 'contact';
  const activeLocation = locations.find(location => location.id === activeLocationId);
  const locationOrders = orders.filter(order => order.locationId === activeLocationId);
  const locationCustomerIds = new Set(locationOrders.map(order => order.customerId));
  const pendingCustomerIds = new Set(reviewRequests.filter(request => request.status === 'pending' && request.origin !== 'qr').flatMap(request => {
    const order = locationOrders.find(order => order.id === request.orderId && order.status === 'completed');
    return order && !isAirbnbStay(order.source) ? [order.customerId] : [];
  }));
  const [search, setSearch] = useState('');
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  useEffect(() => { setIsDrawerOpen(false); setSelectedRequestId(null); }, [activeLocationId]);

  const selectedRequest = reviewRequests.find(r => r.id === selectedRequestId) || null;
  const selectedOrder = selectedRequest ? (orders.find(o => o.id === selectedRequest.orderId) || null) : null;
  const selectedCustomer = selectedOrder ? (customers.find(c => c.id === selectedOrder.customerId) || null) : null;
  const selectedEvents = selectedRequestId ? messageEvents.filter(e => e.requestId === selectedRequestId) : [];

  const handleOpenDrawer = (requestId: string) => {
    setSelectedRequestId(requestId);
    setIsDrawerOpen(true);
  };

  const handleCloseDrawer = () => {
    setIsDrawerOpen(false);
    setSelectedRequestId(null);
  };

  // Anyone who can add guests can fix or cancel one; deleting is for administrators.
  const stayActions = selectedRequest && selectedOrder && selectedCustomer ? {
    onSave: async (values: Parameters<typeof updateGuestStay>[2]) => {
      await updateGuestStay(selectedCustomer.id, selectedOrder.id, values);
      toast.success(`Saved ${values.firstName.trim()} ${values.lastName.trim()}.`);
    },
    onSetCancelled: async (cancelled: boolean) => {
      await setStayCancelled(selectedOrder.id, cancelled);
      toast.success(cancelled ? 'Stay cancelled. Nothing more will be sent to it.' : 'Stay restored.');
    },
    onDelete: isAdmin(role) ? async () => {
      await deleteGuestStay(selectedCustomer.id, selectedOrder.id);
      handleCloseDrawer();
      toast.success(`Deleted ${guestDisplayName(selectedCustomer, selectedRequest.origin)}.`);
    } : undefined,
    otherStays: orders.filter(order => order.customerId === selectedCustomer.id && order.id !== selectedOrder.id).length,
    hasNotes: feedbacks.some(feedback => feedback.requestId === selectedRequest.id),
  } : undefined;

  const handleResend = async (requestId: string): Promise<boolean> => {
    const result = await triggerSingleResend(requestId);
    if (!result.success) toast.error(result.error || 'Sending could not be confirmed.');
    else if (result.partial) toast.info(result.message || 'Only one channel was accepted.');
    else toast.success(result.message || 'Accepted by the provider; delivery is not confirmed.');
    return result.success;
  };

  // Build a map: customerId -> latest request
  const customerRequestMap = new Map<string, typeof reviewRequests[0]>();
  reviewRequests.forEach(r => {
    const order = locationOrders.find(o => o.id === r.orderId);
    if (order) {
      const existing = customerRequestMap.get(order.customerId);
      if (!existing || new Date(r.sentAt || 0) > new Date(existing.sentAt || 0)) {
        customerRequestMap.set(order.customerId, r);
      }
    }
  });

  const filteredCustomers = customers.filter(c => {
    if (!locationCustomerIds.has(c.id)) return false;
    if (contactFilter && (!pendingCustomerIds.has(c.id) || (activeLocation?.enableEmail && c.email?.trim()) || (activeLocation?.enableSms && c.phone?.trim()))) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      c.firstName?.toLowerCase().includes(q) ||
      c.lastName?.toLowerCase().includes(q) ||
      c.email?.toLowerCase().includes(q) ||
      c.phone?.toLowerCase().includes(q)
    );
  });

  const timezone = activeLocation?.timezone || undefined;
  const testLabel = <span className="ml-2 rounded-full border border-line px-2 py-0.5 text-xs font-medium text-ink-muted">Your test</span>;
  const rows = filteredCustomers.map(customer => {
    const request = customerRequestMap.get(customer.id);
    const stay = request ? orders.find(order => order.id === request.orderId) : undefined;
    return {
      customer, request,
      name: guestDisplayName(customer, request?.origin),
      // "Email me a test" lands here as a guest named Test Send; say it's the host's own.
      test: stay?.source === 'reviewsail_test',
      status: request ? guestStatus(request, messageEvents, feedbacks, stay?.source, stay?.status) : null,
    };
  // Most recent activity first; guests with none yet go last.
  }).sort((a, b) => (Date.parse(b.status?.lastActivity ?? '') || 0) - (Date.parse(a.status?.lastActivity ?? '') || 0));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Guests"
        description="Everyone you’ve asked, and how far each guest got."
        action={
          <Button icon={FileUp} onClick={() => navigate('/import')}>
            Add guests
          </Button>
        }
      />

      {contactFilter && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-caution-soft px-4 py-3 text-sm text-caution"><span>Guests waiting to send who have no email or phone. Open one and use Edit to add theirs.</span><button className="font-medium underline pointer-coarse:min-h-11" onClick={() => setSearchParams({})}>Show all guests</button></div>}
      {/* Search only earns its place once the list is long. */}
      {(locationCustomerIds.size > SEARCH_FROM || search) && <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-ink-faint" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by name, email, or phone..."
          aria-label="Search guests"
          className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-line bg-card text-sm focus:border-brand-500 focus:ring-brand-500"
        />
      </div>}

      {filteredCustomers.length === 0 ? (
        <div className="rounded-xl border border-line bg-card">
          {/* A failed search and an empty account are different situations. */}
          {contactFilter && !search.trim() ? (
            <EmptyState icon={User} size="sm" bare title="No guests are missing contact details" description="Use Show all guests to return to this property’s guest list." />
          ) : search.trim() ? (
            <EmptyState icon={Search} size="sm" bare title="No guests match that search" description="Try part of a name, an email address, or a phone number." />
          ) : (
            <EmptyState icon={User} size="sm" bare title="No guests yet" description="Add a checkout report or enter a guest by hand."
              action={<Button icon={FileUp} onClick={() => navigate('/import')}>Add guests</Button>} />
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-line bg-card">
          {/* Phones and tablets: one tappable row per guest. */}
          <ul className="divide-y divide-line lg:hidden" aria-label="Guests">
            {rows.map(({ customer, request, name, test, status }) => (
              <li key={customer.id}>
                <button type="button" disabled={!request} onClick={() => request && handleOpenDrawer(request.id)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-4 text-left hover:bg-canvas disabled:cursor-default">
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-ink">{name}{test && testLabel}</span>
                    <span className="mt-1 block truncate text-xs text-ink-muted">{customer.email || customer.phone || 'No email or phone'}</span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    {status ? <GuestStatusPill status={status} /> : <span className="text-xs text-ink-faint">Not asked yet</span>}
                    <span className="text-xs text-ink-faint">{formatInviteTime(status?.lastActivity, timezone)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <table className="hidden min-w-full divide-y divide-line lg:table">
            <thead className="bg-canvas">
              <tr>
                <th className="px-5 py-3 text-left text-xs font-medium text-ink-muted">Guest</th>
                <th className="px-5 py-3 text-left text-xs font-medium text-ink-muted">Contact</th>
                <th className="px-5 py-3 text-left text-xs font-medium text-ink-muted">Status</th>
                <th className="px-5 py-3 text-left text-xs font-medium text-ink-muted">Last activity</th>
                <th className="px-5 py-3"><span className="sr-only">Details</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map(({ customer, request, name, test, status }) => (
                <tr key={customer.id} className="hover:bg-canvas/50">
                  <td className="whitespace-nowrap px-5 py-4 text-sm font-medium text-ink">{name}{test && testLabel}</td>
                  <td className="px-5 py-4">
                    <div className="space-y-1 text-xs text-ink-muted">
                      {customer.email && <div className="flex items-center gap-1.5"><Mail className="h-3 w-3" aria-hidden="true" /><span>{customer.email}</span></div>}
                      {customer.phone && <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <a href={'tel:' + customer.phone} className="inline-flex min-h-8 pointer-coarse:min-h-11 items-center gap-1.5 hover:text-brand-700"><Phone className="h-3 w-3" aria-hidden="true" /><span>{customer.phone}</span></a>
                        <WhatsAppLink phone={customer.phone} className="min-h-8 gap-1 text-xs" />
                      </div>}
                      {!customer.email && !customer.phone && <span className="text-ink-faint">No email or phone</span>}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-5 py-4">{status ? <GuestStatusPill status={status} /> : <span className="text-xs text-ink-faint">Not asked yet</span>}</td>
                  <td className="whitespace-nowrap px-5 py-4 text-sm text-ink-muted">{formatInviteTime(status?.lastActivity, timezone)}</td>
                  <td className="whitespace-nowrap px-5 py-4 text-right">
                    {request && <button type="button" onClick={() => handleOpenDrawer(request.id)} aria-label={`View details for ${name}`}
                      className="rounded-lg p-1.5 text-ink-faint transition-colors hover:bg-muted hover:text-ink-muted pointer-coarse:min-h-11 pointer-coarse:min-w-11"><Eye className="h-4 w-4" aria-hidden="true" /></button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {isDrawerOpen && (
        <GuestDetailPanel
          key={selectedRequestId ?? undefined}
          request={selectedRequest}
          order={selectedOrder}
          customer={selectedCustomer}
          events={selectedEvents}
          onClose={handleCloseDrawer}
          onResend={handleResend}
          actions={stayActions}
        />
      )}
    </div>
  );
}
