import { GUEST_STATUS_STYLE, type guestStatus } from '../../lib/guestStatus';

/** The guest's one plain status, shared by the Overview and the guest list. */
export function GuestStatusPill({ status }: { status: ReturnType<typeof guestStatus> }) {
  return <span className={`inline-flex whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${GUEST_STATUS_STYLE[status.key]}`}>{status.label}</span>;
}
