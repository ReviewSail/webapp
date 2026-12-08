import { useEffect, useState } from 'react';
import { Star } from 'lucide-react';
import { format } from 'date-fns';
import { useInboxFeed } from '../../hooks/useInboxFeed';
import { useAuth } from '../../context/AuthContext';
import type { InboxCursor, InboxRow } from '../../lib/inboxFeed';
import { formatInviteTime } from '../../lib/timezones';

type Props = {
  /** Show only this property's messages, as the sidebar badge does. */
  locationId?: string | null;
  /** The property's timezone, so times match the rest of the app. */
  timezone?: string;
  /** An email or phone to reply to, when the guest left one. */
  contactFor?: (row: InboxRow) => string | null;
  /** A message to open, from the link in an owner alert email. */
  focusId?: string | null;
  /** The guest's name as the guest list shows it. */
  nameFor?: (row: InboxRow) => string;
};

/**
 * Everything guests send privately, in one list. "New" is exactly what the
 * sidebar badge counts: unread messages other than plain happy ratings.
 */
export const needsOwner = (row: Pick<InboxRow, 'isRead' | 'kind'>) => !row.isRead && row.kind !== 'rating';

export function PrivateFeedbackInbox(props: Props) {
  const { session } = useAuth();
  // Reset page and tab state on identity changes as well as the feed cache.
  return <InboxContents key={session?.user.id ?? 'signed-out'} {...props} />;
}

function InboxContents({ locationId, timezone, contactFor, focusId, nameFor }: Props) {
  const [cursor, setCursor] = useState<InboxCursor | null>(null);
  const feed = useInboxFeed(cursor);
  const [chosenTab, setChosenTab] = useState<'new' | 'all' | null>(null);
  const [readError, setReadError] = useState('');
  const [doneId, setDoneId] = useState<string | null>(null);

  const rows = (feed.data?.rows ?? [])
    // An alert email can link to another property's message: show it anyway.
    .filter(row => !locationId || row.locationId === locationId || row.id === focusId)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const newRows = rows.filter(needsOwner);
  const focused = focusId ? rows.find(row => row.id === focusId) : undefined;
  // An alert link to a message already dealt with opens on All, so it shows.
  const tab = chosenTab ?? (focused && !needsOwner(focused) ? 'all' : 'new');
  const shown = tab === 'new' ? newRows : rows;

  useEffect(() => {
    if (focused) document.getElementById(`message-${focused.id}`)?.scrollIntoView?.({ block: 'center' });
  }, [focused?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const markDone = async (row: InboxRow) => {
    setReadError('');
    setDoneId(row.id);
    try { await feed.markRead(row.id, { closeHelpReport: row.kind === 'recovery' }); }
    catch { setReadError('Could not mark this message as done. Please try again.'); }
    finally { setDoneId(null); }
  };

  if (!feed.signedIn) return <p role="alert">Sign in to view feedback.</p>;

  if (feed.isPending) {
    return (
      <div className="rounded-xl border border-line bg-card p-12 text-center">
        {feed.fetchStatus === 'paused' && <p role="alert" className="mb-4 text-sm text-caution">You appear to be offline. Messages will load when the connection returns.</p>}
        <div role="status" aria-label="Loading messages" className="mx-auto h-4 w-48 animate-pulse rounded bg-line" />
      </div>
    );
  }

  const failed = feed.isError || feed.data?.denied;
  const tabButton = (key: 'new' | 'all', label: string, count?: number) => (
    <button type="button" aria-pressed={tab === key} onClick={() => setChosenTab(key)}
      className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm ${tab === key ? 'bg-brand-50 font-semibold text-brand-700' : 'text-ink-muted hover:text-ink'}`}>
      {label}
      {count ? <span className="tnum rounded-full bg-brand-600 px-1.5 text-xs font-semibold leading-5 text-white">{count}</span> : null}
    </button>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1">{tabButton('new', 'New', newRows.length)}{tabButton('all', 'All')}</div>
        <p role="status" className="text-xs text-ink-faint">
          {feed.isFetching ? 'Checking…' : feed.dataUpdatedAt && !feed.data?.denied
            ? `Checked ${format(new Date(feed.dataUpdatedAt), 'h:mm:ss a')}` : 'Not checked yet'}
          {cursor ? ' · Viewing older messages' : ''}
        </p>
      </div>

      {failed && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-critical-soft p-3 text-sm text-critical">
        <span>{feed.data?.denied ? 'Your account access could not be verified. Sign in again or retry.'
          : 'Could not check for new messages. What you see is from the last successful check.'}</span>
        <button type="button" onClick={() => void feed.refetch()} disabled={feed.isFetching} className="min-h-9 rounded-lg border border-critical/30 px-3 font-medium">Try again</button>
      </div>}
      {feed.fetchStatus === 'paused' && <p role="alert" className="text-sm text-caution">You appear to be offline. Checking resumes when the connection returns.</p>}
      {readError && <p role="alert" className="text-sm text-critical">{readError}</p>}

      {shown.length === 0 && !failed ? (
        <p className="rounded-xl border border-line bg-card p-8 text-center text-sm text-ink-muted">
          {tab === 'new' ? 'Nothing new. You’re all caught up.' : 'No messages yet. Private notes and help requests from guests appear here.'}
        </p>
      ) : shown.length > 0 ? (
        <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-card">
          {shown.map(row => {
            const contact = contactFor?.(row) ?? row.guestEmail;
            const isNew = needsOwner(row);
            return (
              <li key={row.id} id={`message-${row.id}`} aria-current={row.id === focusId ? 'true' : undefined}
                className={`p-4 sm:p-5 ${row.id === focusId ? 'bg-brand-50/40 ring-2 ring-inset ring-brand-500' : ''}`}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {isNew && <span className="h-2 w-2 rounded-full bg-brand-600" aria-label="New" />}
                  <span className="font-medium text-ink">{nameFor?.(row) ?? row.guestName}</span>
                  {locationId && row.locationId !== locationId && <span className="text-xs text-ink-muted">{row.locationName}</span>}
                  {row.kind === 'recovery'
                    ? <span className="rounded-full bg-caution-soft px-2 py-0.5 text-xs font-medium text-caution">Asked for help</span>
                    : row.starRating ? <span role="img" aria-label={`${row.starRating} out of 5 stars`} className="flex gap-0.5">
                      {[1, 2, 3, 4, 5].map(star => <Star key={star} aria-hidden="true" className={`h-3.5 w-3.5 ${star <= row.starRating! ? 'fill-star text-star' : 'text-line'}`} />)}
                    </span> : null}
                  <time dateTime={row.createdAt} className="ml-auto text-xs text-ink-muted">{formatInviteTime(row.createdAt, timezone)}</time>
                </div>
                <p className="mt-2 whitespace-pre-line break-words text-sm text-ink">{row.feedbackText?.trim() || 'No message, rating only.'}</p>
                {(contact || isNew || row.isRead) && <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                  {contact ? <a href={contact.includes('@') ? `mailto:${contact}` : `tel:${contact.replace(/[^\d+]/g, '')}`} className="break-all text-sm text-brand-700 underline underline-offset-2">{contact}</a> : <span />}
                  {isNew ? <button type="button" onClick={() => void markDone(row)} disabled={doneId !== null}
                      className="min-h-9 rounded-lg border border-line px-3 text-sm font-medium text-ink hover:bg-canvas disabled:opacity-60">Mark as done</button>
                    : row.isRead ? <span className="text-xs font-medium text-ink-muted">Done</span> : null}
                </div>}
              </li>
            );
          })}
        </ul>
      ) : null}

      {(cursor || feed.data?.hasMore) && <div className="flex flex-wrap gap-3">
        {cursor && <button type="button" className="min-h-10 rounded-lg border border-line px-3 text-sm" onClick={() => setCursor(null)}>Back to newest</button>}
        {feed.data?.hasMore && <button type="button" disabled={feed.isFetching || feed.isError} className="min-h-10 rounded-lg border border-line px-3 text-sm" onClick={() => {
          const last = feed.data?.rows.at(-1);
          if (last) setCursor({ createdAt: last.createdAt, id: last.id });
        }}>Show older messages</button>}
      </div>}
    </div>
  );
}
