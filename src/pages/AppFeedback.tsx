import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Image as ImageIcon, MessageSquarePlus } from 'lucide-react';
import { supabase } from '../integrations/supabase/client';
import { useAuth } from '../context/AuthContext';
import { fetchAllPages } from '../lib/pagedFetch';
import { cn } from '../lib/utils';
import {
  APP_FEEDBACK_COLUMNS,
  APP_FEEDBACK_PHOTOS,
  FEEDBACK_KINDS,
  appFeedbackKey,
  kindLabel,
  pageName,
  type AppFeedbackNote,
  type FeedbackKind,
} from '../lib/appFeedback';
import { PageHeader } from '../components/ui/PageHeader';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';

const KIND_TONES: Record<FeedbackKind, string> = {
  broken: 'bg-critical-soft text-critical',
  confusing: 'bg-caution-soft text-caution',
  idea: 'bg-brand-50 text-brand-700',
  love: 'bg-positive-soft text-positive',
};

/**
 * A note's photo, fetched only when asked for: the bucket is private, so each
 * look needs a short-lived signed link (see the storage rule in AI_RULES.md).
 */
function NotePhoto({ path }: { path: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');

  const show = async () => {
    setState('loading');
    // EGRESS-COST: low — one signed link, then one shrunk photo, on a click.
    const { data, error } = await supabase.storage.from(APP_FEEDBACK_PHOTOS).createSignedUrl(path, 60 * 60);
    if (error || !data) { setState('failed'); return; }
    setUrl(data.signedUrl);
    setState('idle');
  };

  if (url) {
    return (
      <a href={url} target="_blank" rel="noreferrer" className="mt-3 block w-fit">
        <img src={url} alt="Photo sent with this note" className="max-h-80 rounded-lg border border-line object-contain" />
      </a>
    );
  }
  return (
    <button
      type="button"
      onClick={() => { void show(); }}
      disabled={state === 'loading'}
      className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:underline disabled:opacity-60 pointer-coarse:min-h-11"
    >
      <ImageIcon className="h-4 w-4" aria-hidden="true" />
      {state === 'loading' ? 'Loading photo…' : state === 'failed' ? "Couldn't load the photo. Try again" : 'Show photo'}
    </button>
  );
}

/** Everything the team has sent with the "Feedback on the app" button, newest first. */
export default function AppFeedback() {
  const { user } = useAuth();

  // EGRESS-COST: low — a test team's notes, named columns only, cached for the
  // durations in src/lib/queryClient.ts. RLS limits it to the caller's account.
  const notes = useQuery({
    queryKey: appFeedbackKey(user?.id),
    enabled: !!user,
    queryFn: () =>
      fetchAllPages<AppFeedbackNote>('app_feedback', () =>
        supabase
          .from('app_feedback')
          .select(APP_FEEDBACK_COLUMNS)
          .order('created_at', { ascending: false })
          .order('id'),
      ),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="App feedback"
        description="What your team has sent with the Feedback on the app button, newest first."
      />

      {notes.isPending ? (
        <p className="text-sm text-ink-muted">Loading…</p>
      ) : notes.isError ? (
        <div role="alert" className="space-y-2 text-sm">
          <p className="text-critical">Feedback couldn't be loaded.</p>
          <button type="button" className="font-medium text-brand-700 underline pointer-coarse:min-h-11" onClick={() => { void notes.refetch(); }}>
            Try again
          </button>
        </div>
      ) : notes.data.length === 0 ? (
        <EmptyState
          icon={MessageSquarePlus}
          title="No feedback yet"
          description="Notes sent with the Feedback on the app button show up here."
        />
      ) : (
        <ul className="space-y-3">
          {notes.data.map(note => {
            const Icon = FEEDBACK_KINDS.find(item => item.value === note.kind)?.icon ?? MessageSquarePlus;
            const details = [
              note.user_email,
              note.property_name,
              note.page ? pageName(note.page.split('?')[0]) : null,
              note.device,
              note.app_version ? `v${note.app_version}` : null,
            ].filter(Boolean);
            return (
              <li key={note.id}>
                <Card className="p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold', KIND_TONES[note.kind])}>
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      {kindLabel(note.kind)}
                    </span>
                    <time dateTime={note.created_at} className="tnum text-xs text-ink-muted">
                      {format(new Date(note.created_at), 'MMM d, yyyy h:mm a')}
                    </time>
                  </div>
                  <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-ink">{note.message}</p>
                  {note.expected && (
                    <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-ink-muted">
                      <span className="font-medium text-ink">Expected: </span>{note.expected}
                    </p>
                  )}
                  {note.photo_path && <NotePhoto path={note.photo_path} />}
                  {details.length > 0 && (
                    <p className="mt-3 border-t border-line pt-2.5 text-xs text-ink-muted">{details.join(' · ')}</p>
                  )}
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
