import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../integrations/supabase/client';
import { comingUp, readUpcoming } from '../../lib/comingUp';
import { browserTimezone } from '../../lib/timezones';
import type { Customer, Order } from '../../context/ReviewSailContext';

const HOURS = 72;

/** What the hourly run will send to this property's guests in the next three days. */
export function ComingUp({ locationId, timezone, orders, customers, now, deviceZone = browserTimezone() }: {
  locationId: string; timezone: string; orders: Order[]; customers: Customer[]; now: Date; deviceZone?: string;
}) {
  const query = useQuery({
    // Under the 'reviewsail' root, so it is cleared when the account changes.
    queryKey: ['reviewsail', 'upcoming', locationId],
    staleTime: 60_000,
    refetchInterval: 10 * 60_000,
    refetchIntervalInBackground: false,
    queryFn: async ({ signal }) => {
      // EGRESS-COST: low — at most one row per stay due in the next 3 days:
      // stay id, kind and time, no contact details.
      const { data, error } = await supabase.rpc('upcoming_guest_messages', { p_location_id: locationId, p_hours: HOURS }).abortSignal(signal);
      if (error) throw new Error('Could not check planned messages');
      const rows = readUpcoming(data);
      if (!rows) throw new Error('Unexpected planned messages');
      return rows;
    },
  });
  const lines = query.data ? comingUp({ rows: query.data, orders, customers, timezone, deviceZone, now }) : [];
  return (
    <section className="rounded-xl border border-line bg-card px-5 sm:px-6" aria-labelledby="coming-up-heading" aria-busy={query.isPending}>
      <h2 id="coming-up-heading" className="pt-5 text-lg font-semibold tracking-tight">Coming up</h2>
      {query.isPending ? <div aria-hidden="true" className="animate-pulse py-4"><div className="h-4 w-2/3 rounded bg-line" /></div>
        : query.isError ? <p className="py-4 text-sm text-ink-muted">Couldn’t check what’s planned right now. Messages still go out as scheduled.</p>
        : lines.length === 0 ? <p className="py-4 text-sm text-ink-muted">Nothing planned for the next 3 days.</p>
        : <ul className="divide-y divide-line">{lines.map(line => <li key={line.key} className="flex flex-col gap-x-6 gap-y-1 py-4 sm:flex-row sm:items-baseline">
            <span className="shrink-0 sm:w-44">
              <span className="tnum block text-sm font-medium text-ink">{line.when}</span>
              {line.yours && <span className="tnum block text-xs text-ink-muted">{line.yours}</span>}
            </span>
            <span className="text-sm text-ink-muted"><span className="text-ink">{line.what}</span> to {line.guests}</span>
          </li>)}</ul>}
    </section>
  );
}
