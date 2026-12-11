import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../integrations/supabase/client';
import { Button } from '../ui/Button';
import { ownerAlertLabels, ownerAlertReasons, readOwnerAlerts, type OwnerAlertSnapshot } from '../../lib/ownerAlerts';

export function OwnerFeedbackAlerts() {
  const { session, role } = useAuth();
  // A new owner must never inherit the previous owner's status/draft mutation.
  if (!session?.user.id || role !== 'admin') return null;
  return <OwnerAlertsForUser key={session.user.id} userId={session.user.id} />;
}

function OwnerAlertsForUser({ userId }: { userId: string }) {
  const client = useQueryClient();
  const key = ['owner-alerts', userId] as const;
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [notice, setNotice] = useState('');
  const busy = useRef(false);
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const query = useQuery({
    queryKey: key, staleTime: 0, gcTime: 0, retry: false,
    refetchInterval: 30_000, refetchIntervalInBackground: false,
    refetchOnWindowFocus: 'always', refetchOnReconnect: 'always',
    queryFn: async ({ signal }): Promise<OwnerAlertSnapshot | null> => {
      const previous = client.getQueryData<OwnerAlertSnapshot | null>(key) ?? undefined;
      // EGRESS-COST: low — conditional route-local check; 10 small job metadata
      // rows maximum, no feedback text/history. Explicit 30s cache-floor exception.
      const { data, error } = await supabase.rpc('get_owner_alert_status_v1', { p_known_version: previous?.version ?? null }).abortSignal(signal);
      if (['42501','PGRST301','PGRST303'].includes(error?.code ?? '')) return null;
      if (error) throw new Error('Could not check owner alerts');
      return readOwnerAlerts(data, previous);
    },
  });
  const state = query.data;
  async function toggle() {
    if (!state || busy.current) return;
    busy.current = true; setSaving(true); setSaveError(''); setNotice('');
    const enabled = !state.enabled;
    try {
      await client.cancelQueries({ queryKey: key });
      // EGRESS-COST: one small verified preference acknowledgement. No email is
      // sent by this button and old feedback is never backfilled.
      const { data, error } = await supabase.rpc('set_owner_alert_preference_v1', { p_enabled: enabled, p_account_id: state.accountId });
      // A late response after logout/user switch must not recreate cleared PII
      // in the shared query cache. The already-started server write may finish.
      if (!active.current) return;
      if (error || data?.enabled !== enabled || data?.accountId !== state.accountId) throw new Error('Preference not confirmed');
      client.setQueryData(key, { ...state, enabled, version: '' });
      setNotice(enabled ? 'Problem alerts are on. You’ll get an email about new reports from now on.' : 'Problem alerts are off. An email already on its way may still arrive.');
      await client.invalidateQueries({ queryKey: key });
    } catch { if (active.current) setSaveError('We couldn’t confirm the change. Check again, then try once more.'); }
    finally { busy.current = false; if (active.current) setSaving(false); }
  }
  const workerStale = !state?.worker || state.worker.state !== 'ready' || Date.now() - Date.parse(state.worker.checkedAt) > 10 * 60_000;
  const deliveryProblem = query.isError || (state?.enabled && (workerStale || state.attentionCount > 0));
  return <section aria-label="Problem alerts" className="rounded-xl border border-line bg-card p-4 sm:p-5 space-y-3">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="font-semibold text-ink">Problem alerts{deliveryProblem && <span className="ml-2 text-sm font-normal text-caution">Check alert emails</span>}</h2>
        <p className="mt-1 text-sm text-ink-muted">We email you when a guest reports a problem or rates their stay 1–3 stars, even when ReviewSail is closed.</p>
      </div>
      <Button variant="secondary" size="sm" onClick={() => { void query.refetch(); }} disabled={saving || query.isFetching}>Check again</Button>
    </div>
    {query.fetchStatus === 'paused' ? <p role="alert" className="text-sm text-critical">You’re offline, so we can’t check problem alerts.</p> : null}
    {query.isPending ? <p role="status" className="text-sm text-ink-muted">Checking problem alerts…</p> : null}
    {query.isError ? <p role="alert" className="text-sm text-critical">We couldn’t check problem alerts just now. What you see is from the last check.</p> : null}
    {state === null ? <p role="alert" className="text-sm text-critical">Only an administrator can see problem alerts.</p> : null}
    {state ? <>
      <p className="text-sm text-ink-muted">{state.email ? <>Sent to <span className="break-all text-ink">{state.email}</span>, your sign-in email.</> : 'Confirm your sign-in email to turn these on.'}</p>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-medium">Problem alerts: {state.enabled ? 'On' : 'Off'}</span>
        <Button variant="secondary" size="sm" loading={saving} disabled={query.isError || (!state.enabled && !state.email)} onClick={() => { void toggle(); }}>{state.enabled ? 'Turn off problem alerts' : 'Turn on problem alerts'}</Button>
      </div>
      {workerStale ? <p role="alert" className="text-sm text-critical">We can’t confirm alert emails are going out right now. Check Guest feedback here until this goes away.</p> : <p className="text-xs text-ink-muted">Alert sending is running.</p>}
      {state.attentionCount > 0 ? <p role="alert" className="text-sm text-critical">{state.attentionCount === 1 ? '1 alert email may not have arrived.' : `${state.attentionCount} alert emails may not have arrived.`} Check Guest feedback here, and tell support if it keeps happening. These aren’t sent again.</p> : null}
      {state.recent.length ? <details>
        <summary className="cursor-pointer text-sm font-medium pointer-coarse:py-3">Last {state.recent.length} alert emails</summary>
        <ul className="mt-3 space-y-3 text-sm">{state.recent.map(job => <li key={job.id} className="border-t border-line pt-2">
          <p className="font-medium">{job.property} · <time dateTime={job.createdAt}>{new Date(job.createdAt).toLocaleString()}</time></p>
          <p>{ownerAlertLabels[job.status]}</p>
          {job.reason && ownerAlertReasons[job.reason] ? <p className="text-xs text-ink-muted">{ownerAlertReasons[job.reason]}</p> : null}
        </li>)}</ul>
      </details> : <p className="text-xs text-ink-muted">No alert emails yet. Turning alerts on doesn’t send emails about earlier feedback.</p>}
    </> : null}
    {saveError ? <p role="alert" className="text-sm text-critical">{saveError}</p> : null}
    {notice ? <p role="status" className="text-sm text-ink-muted">{notice}</p> : null}
    <p className="text-xs text-ink-muted">Only you get these emails, not the guest. To answer a guest, use Booking.com or however you usually reach them.</p>
  </section>;
}
