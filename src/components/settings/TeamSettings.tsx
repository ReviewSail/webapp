import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Users, UserPlus, Mail, Trash2, RefreshCw, Send, X, Inbox, BellRing, KeyRound } from 'lucide-react';
import { supabase } from '../../integrations/supabase/client';
import { useAuth } from '../../context/AuthContext';
import { useReviewSail, type SubscriptionStatus } from '../../context/ReviewSailContext';
import { readFunctionError } from '../../lib/functionError';
import { fetchAllPages } from '../../lib/pagedFetch';
import { personName } from '../../lib/names';
import { hasPlan, PLAN_PRICE, startPlanLabel, TRIAL_DAYS } from '../../lib/plan';
import { Card, CardHeader } from '../ui/Card';
import { EmptyState } from '../ui/EmptyState';
import { useToast } from '../ui/Toast';

interface Member {
  id: string;
  email: string | null;
  full_name: string | null;
  role: 'admin' | 'staff';
  created_at: string | null;
}

interface Invitation {
  id: string;
  email: string;
  role: 'admin' | 'staff';
  expires_at: string;
  created_at: string;
}

const roleLabel = (role: string) => (role === 'admin' ? 'Admin' : 'Staff');

const rolePill = (role: string) =>
  role === 'admin'
    ? 'bg-brand-50 text-brand-700 border-brand-200'
    : 'bg-canvas text-ink-muted border-line';

const formatDate = (iso: string | null) => (iso ? format(new Date(iso), 'MMM d, yyyy') : '—');

/** What each role can do, in the words the owner sees. Matches the RLS policies. */
const ROLES = [
  { name: 'Staff', does: "Sees guests and feedback, adds stays, and handles problems. Can't open Settings." },
  { name: 'Admin', does: 'Everything you can do, including Settings, billing, and the team.' },
];

const BENEFITS = [
  {
    icon: Inbox,
    title: 'One shared feedback inbox',
    body: 'Everyone sees what guests tell you, the moment they say it.',
  },
  {
    icon: BellRing,
    title: "Problems get fixed while you're away",
    body: 'Your cleaner spots “no hot water” and sorts it before checkout, not after the bad review.',
  },
  {
    icon: KeyRound,
    title: 'No shared passwords',
    body: 'Each person signs in as themselves. Remove someone in one click.',
  },
];

const primaryButton =
  'inline-flex items-center justify-center space-x-2 bg-brand-600 text-white font-semibold py-2.5 px-4 rounded-xl hover:bg-brand-700 transition-colors disabled:opacity-50';

export function TeamSettings() {
  const { user } = useAuth();
  const { subscriptionStatus, loading: accountLoading } = useReviewSail();
  const { toast } = useToast();

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'admin' | 'staff'>('staff');
  const [sending, setSending] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<Member | null>(null);

  // EGRESS-COST: low — a team is a handful of rows, named columns only, and
  // the result is cached for the durations in src/lib/queryClient.ts. This used
  // to re-read on every mount of the Settings page.
  const teamQuery = useQuery({
    queryKey: ['team', user?.id],
    enabled: !!user,
    queryFn: async (): Promise<{ members: Member[]; invitations: Invitation[] }> => {
      // Both reads are already scoped to the caller's account by RLS.
      const [members, invitations] = await Promise.all([
        fetchAllPages<Member>('users (team)', () =>
          supabase.from('users').select('id, email, full_name, role, created_at').order('created_at').order('id'),
        ),
        fetchAllPages<Invitation>('invitations', () =>
          supabase
            .from('invitations')
            .select('id, email, role, expires_at, created_at')
            .eq('status', 'pending')
            .gt('expires_at', new Date().toISOString())
            .order('created_at', { ascending: false })
            .order('id'),
        ),
      ]);
      // Signup's "New Member" is no name: show the email instead.
      return { members: members.map((m) => ({ ...m, full_name: personName(m.full_name) })), invitations };
    },
  });

  // Surfacing the failure, not fetching — the read itself is the query above.
  useEffect(() => {
    if (!teamQuery.error) return;
    console.error('[TeamSettings] load failed', teamQuery.error);
    toast.error("Couldn't load your team. Refresh to try again.");
  }, [teamQuery.error, toast]);

  const members = teamQuery.data?.members ?? [];
  const invitations = teamQuery.data?.invitations ?? [];
  const loading = teamQuery.isPending || accountLoading;
  // Inviting needs the plan or its free trial. invite-team-member and
  // accept_invitation() refuse otherwise; this only avoids offering a form
  // that would fail. People already on the team keep their access.
  const onPlan = hasPlan(subscriptionStatus);

  /** Re-read the team after a write that changed it. */
  const load = async () => {
    await teamQuery.refetch();
  };

  const adminCount = members.filter((m) => m.role === 'admin').length;

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = inviteEmail.trim();
    if (!email) return;

    setSending(true);
    try {
      const { data, error } = await supabase.functions.invoke('invite-team-member', {
        body: { email, role: inviteRole },
      });
      // A non-2xx response arrives as an error whose body holds our message.
      if (error) {
        throw new Error(await readFunctionError(error, "Couldn't send the invite. Try again."));
      }
      setInviteEmail('');
      setInviteRole('staff');
      toast.success(
        data?.emailed === false
          ? `Invite created for ${email}. Email sending is not configured, so share the link from the function logs.`
          : `Invite sent to ${email}.`
      );
      await load();
    } catch (err: any) {
      toast.error(err.message || "Couldn't send the invite. Try again.");
    } finally {
      setSending(false);
    }
  };

  const handleRevoke = async (invitation: Invitation) => {
    setBusyId(invitation.id);
    try {
      const { error } = await supabase
        .from('invitations')
        .update({ status: 'revoked' })
        .eq('id', invitation.id);
      if (error) throw error;
      toast.success(`Invite to ${invitation.email} revoked.`);
      await load();
    } catch (err: any) {
      toast.error(err.message || "Couldn't revoke the invite. Try again.");
    } finally {
      setBusyId(null);
    }
  };

  const handleResend = async (invitation: Invitation) => {
    setBusyId(invitation.id);
    try {
      const { error } = await supabase.functions.invoke('invite-team-member', {
        body: { email: invitation.email, role: invitation.role },
      });
      if (error) throw new Error(await readFunctionError(error, "Couldn't resend the invite. Try again."));
      toast.success(`Invite resent to ${invitation.email}.`);
      await load();
    } catch (err: any) {
      toast.error(err.message || "Couldn't resend the invite. Try again.");
    } finally {
      setBusyId(null);
    }
  };

  const handleRoleChange = async (member: Member, role: 'admin' | 'staff') => {
    if (role === member.role) return;
    setBusyId(member.id);
    try {
      const { error } = await supabase.from('users').update({ role }).eq('id', member.id);
      if (error) throw error;
      toast.success(`${member.full_name || member.email} is now ${roleLabel(role).toLowerCase()}.`);
      await load();
    } catch (err: any) {
      toast.error(
        // Raised by the users_prevent_last_admin_removal trigger.
        (err.message || '').includes('last_admin')
          ? 'Every account needs at least one admin. Promote someone else first.'
          : err.message || "Couldn't change that role. Try again."
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (member: Member) => {
    setBusyId(member.id);
    try {
      const { error } = await supabase.from('users').delete().eq('id', member.id);
      if (error) throw error;
      toast.success(`${member.full_name || member.email} no longer has access.`);
      setConfirmRemove(null);
      await load();
    } catch (err: any) {
      toast.error(
        (err.message || '').includes('last_admin')
          ? 'Every account needs at least one admin. Promote someone else first.'
          : err.message || "Couldn't remove that person. Try again."
      );
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return (
      <Card className="p-12 flex justify-center">
        <RefreshCw className="h-5 w-5 animate-spin text-ink-faint" aria-label="Loading your team" />
      </Card>
    );
  }

  // Nobody to manage yet and no plan to invite with: show what a team is for.
  if (!onPlan && members.length <= 1 && invitations.length === 0) {
    return <TeamPitch status={subscriptionStatus} />;
  }

  return (
    <div className="space-y-6">
      {/* Members */}
      <Card className="overflow-hidden">
        <div className="p-6 pb-4">
          <CardHeader icon={Users} title="Your team" description="Everyone who can sign in to this account." />
        </div>

        {members.length <= 1 ? (
          <EmptyState
            icon={Users}
            size="sm"
            bare
            title="You're the only person here"
            description={
              onPlan ? "Invite your co-host or cleaner below, so guest problems get seen while you're away." : undefined
            }
          />
        ) : (
          <ul className="divide-y divide-line border-t border-line">
            {members.map((member) => {
              const isSelf = member.id === user?.id;
              const isBusy = busyId === member.id;
              const name = member.full_name || member.email || 'Unnamed member';
              // The trigger enforces this server-side too; disabling here
              // just avoids offering an action that will always fail.
              const isLastAdmin = member.role === 'admin' && adminCount === 1;

              return (
                <li key={member.id} className="flex items-start gap-3 px-6 py-3 sm:items-center">
                  <div className="h-8 w-8 rounded-full bg-brand-50 text-brand-700 font-bold text-xs flex items-center justify-center shrink-0">
                    {name.slice(0, 2).toUpperCase()}
                  </div>
                  {/* On a phone the controls go under the name, so long addresses stay readable. */}
                  <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-3">
                    <div className="min-w-0 sm:flex-1">
                      <p className="text-sm font-semibold text-ink truncate">
                        {name}
                        {isSelf && <span className="ml-2 text-xs font-normal text-ink-faint">You</span>}
                      </p>
                      {member.full_name && member.email && (
                        <p className="text-xs text-ink-faint truncate">{member.email}</p>
                      )}
                    </div>
                    <div className="mt-2 flex items-center gap-2 sm:mt-0 sm:gap-3">
                      {isLastAdmin ? (
                        <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${rolePill(member.role)}`}>
                          {roleLabel(member.role)}
                        </span>
                      ) : (
                        <select
                          value={member.role}
                          disabled={isBusy}
                          onChange={(e) => handleRoleChange(member, e.target.value as 'admin' | 'staff')}
                          className="rounded-lg border border-line bg-card py-1 pl-2 pr-7 text-xs font-semibold text-ink focus:border-brand-500 focus:ring-brand-500 disabled:opacity-50 pointer-coarse:min-h-11"
                          aria-label={`Role for ${name}`}
                        >
                          <option value="admin">Admin</option>
                          <option value="staff">Staff</option>
                        </select>
                      )}
                      <div className="flex w-8 shrink-0 justify-end pointer-coarse:w-11">
                        {!isSelf && !isLastAdmin && (
                          <button
                            onClick={() => setConfirmRemove(member)}
                            disabled={isBusy}
                            className="p-1.5 hover:bg-critical-soft rounded-lg text-ink-faint hover:text-critical transition-colors disabled:opacity-50 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                            title={`Remove ${name}`}
                            aria-label={`Remove ${name}`}
                          >
                            {isBusy ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {!onPlan && <PlanLapsed status={subscriptionStatus} hasTeammates={members.length > 1} />}
      </Card>

      {/* Pending invites */}
      {invitations.length > 0 && (
        <Card className="overflow-hidden">
          <div className="p-6 pb-4">
            <CardHeader icon={Mail} title="Pending invites" description="Sent, but not accepted yet." />
          </div>
          <div className="divide-y divide-line border-t border-line">
            {invitations.map((invite) => {
              const isBusy = busyId === invite.id;
              return (
                <div
                  key={invite.id}
                  className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-ink truncate">{invite.email}</p>
                    <p className="text-xs text-ink-faint">
                      {roleLabel(invite.role)} · sent {formatDate(invite.created_at)} · expires{' '}
                      {formatDate(invite.expires_at)}
                    </p>
                  </div>
                  <div className="flex items-center space-x-2 shrink-0">
                    {onPlan && (
                      <button
                        onClick={() => handleResend(invite)}
                        disabled={isBusy}
                        className="text-xs font-semibold text-ink-muted hover:text-ink bg-muted hover:bg-line py-1.5 px-3 rounded-lg transition-colors disabled:opacity-50 pointer-coarse:min-h-11"
                      >
                        {isBusy ? 'Working…' : 'Resend'}
                      </button>
                    )}
                    <button
                      onClick={() => handleRevoke(invite)}
                      disabled={isBusy}
                      className="text-xs font-semibold text-critical hover:text-critical hover:bg-critical-soft py-1.5 px-3 rounded-lg transition-colors disabled:opacity-50 pointer-coarse:min-h-11"
                    >
                      Revoke
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* Invite form: only where the server will accept it. */}
      {onPlan && (
        <Card className="p-6 space-y-4">
          <CardHeader
            icon={UserPlus}
            title="Invite someone"
            description="They get an email with a link that works for 7 days."
          />
          <form onSubmit={handleInvite} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-3">
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="cleaner@example.com"
                className="w-full rounded-xl border border-line bg-card py-2.5 px-3 text-sm text-ink focus:border-brand-500 focus:ring-brand-500"
                aria-label="Email address"
              />
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as 'admin' | 'staff')}
                className="rounded-xl border border-line bg-card py-2.5 px-3 text-sm text-ink focus:border-brand-500 focus:ring-brand-500"
                aria-label="Role"
              >
                <option value="staff">Staff</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <button type="submit" disabled={sending || !inviteEmail.trim()} className={primaryButton}>
              {sending ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              <span>{sending ? 'Sending…' : 'Send invite'}</span>
            </button>
          </form>
          <ul className="space-y-1 text-xs text-ink-muted">
            {ROLES.map((r) => (
              <li key={r.name}>
                <span className="font-semibold text-ink">{r.name}.</span> {r.does}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {confirmRemove && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 backdrop-blur-sm p-4 animate-fade-in">
          <div className="bg-card rounded-2xl max-w-md w-full shadow-2xl border border-line p-6 space-y-4">
            <div className="flex items-start justify-between">
              <h2 className="text-lg font-bold text-ink">
                Remove {confirmRemove.full_name || confirmRemove.email}?
              </h2>
              <button
                onClick={() => setConfirmRemove(null)}
                className="p-1 hover:bg-muted rounded-lg text-ink-faint pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                aria-label="Cancel"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-sm text-ink-muted">
              They lose access to this account immediately. Their sign-in still exists, but it will
              show them nothing until someone invites them again.
            </p>
            <div className="flex justify-end space-x-2">
              <button
                onClick={() => setConfirmRemove(null)}
                className="bg-muted text-ink font-semibold py-2.5 px-4 rounded-xl hover:bg-line transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => handleRemove(confirmRemove)}
                disabled={busyId === confirmRemove.id}
                className="bg-critical text-white font-semibold py-2.5 px-4 rounded-xl hover:bg-critical transition-colors disabled:opacity-50"
              >
                {busyId === confirmRemove.id ? 'Removing…' : 'Remove access'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The one way to get the plan back for this status: the trial for an account
 * that never had one (finishing setup starts it), checkout after a trial or plan
 * ended, or the billing portal when a payment failed.
 */
function usePlanAction(status: SubscriptionStatus) {
  const { subscribe, startTrial, openBillingPortal, hasStripePlan, locations } = useReviewSail();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const pastDue = status === 'past_due';
  const trial = !pastDue && status !== 'canceled';
  const settingUp = trial && !locations.some(location => location.onboardingComplete);
  const label = settingUp ? 'Finish setting up' : startPlanLabel(status, hasStripePlan);

  const run = async () => {
    if (settingUp) { navigate('/dashboard'); return; }
    setBusy(true);
    try {
      if (trial) {
        const started = await startTrial();
        if (started.success) toast.success('Your free trial has started.');
        else toast.error(started.error || 'We couldn’t start your free trial. Try again in a moment.');
        return;
      }
      const result = pastDue ? await openBillingPortal() : await subscribe();
      if (result.success && result.url) {
        window.location.href = result.url;
        return;
      }
      toast.error(
        result.error && result.error !== 'no_customer'
          ? result.error
          : "Couldn't open billing. Try again in a moment."
      );
    } finally {
      setBusy(false);
    }
  };

  const button = (
    <button onClick={run} disabled={busy} className={`${primaryButton} shrink-0`}>
      {busy && <RefreshCw className="h-4 w-4 animate-spin" />}
      <span>{busy ? (trial ? 'Starting…' : 'Opening…') : label}</span>
    </button>
  );
  return { button, settingUp, trialEnded: status === 'canceled' && !hasStripePlan };
}

function TeamPitch({ status }: { status: SubscriptionStatus }) {
  const { button, settingUp } = usePlanAction(status);
  const note =
    status === 'past_due'
      ? "Your last payment didn't go through."
      : status === 'canceled'
        ? `${PLAN_PRICE}. Cancel any time.`
        : settingUp ? `Your ${TRIAL_DAYS}-day free trial starts by itself then. No card needed.`
        : `${TRIAL_DAYS} days free, no card needed. Then ${PLAN_PRICE}.`;

  return (
    <Card className="p-6 sm:p-8 space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-ink">Bring your team into ReviewSail</h2>
        <p className="mt-1 text-sm text-ink-muted">
          Give your co-host, cleaner, or manager their own sign-in. Included with your plan.
        </p>
      </div>

      <ul className="space-y-4">
        {BENEFITS.map(({ icon: Icon, title, body }) => (
          <li key={title} className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50">
              <Icon className="h-[18px] w-[18px] text-brand-600" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink">{title}</p>
              <p className="text-sm text-ink-muted">{body}</p>
            </div>
          </li>
        ))}
      </ul>

      <div className="grid gap-3 sm:grid-cols-2">
        {ROLES.map((r) => (
          <div key={r.name} className="rounded-lg border border-line bg-canvas p-3">
            <p className="text-sm font-semibold text-ink">{r.name}</p>
            <p className="mt-0.5 text-xs text-ink-muted">{r.does}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {button}
        <p className="text-xs text-ink-muted">{note}</p>
      </div>
    </Card>
  );
}

function PlanLapsed({ status, hasTeammates }: { status: SubscriptionStatus; hasTeammates: boolean }) {
  const { button, trialEnded } = usePlanAction(status);
  const reason =
    status === 'past_due'
      ? "Your last payment didn't go through, so nobody new can join."
      : status === 'canceled'
        ? `Your ${trialEnded ? 'free trial' : 'plan'} has ended, so nobody new can join.`
        : 'Inviting people comes with your plan.';

  return (
    <div className="border-t border-line px-6 py-4 flex flex-col sm:flex-row sm:items-center gap-3">
      <p className="flex-1 text-sm text-ink-muted">
        {reason}
        {hasTeammates && ' Everyone already here keeps their access.'}
      </p>
      {button}
    </div>
  );
}
