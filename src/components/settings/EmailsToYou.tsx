import { useEffect, useId, useState } from 'react';
import { Mail } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useReviewSail } from '../../context/ReviewSailContext';
import { OwnerFeedbackAlerts } from '../dashboard/OwnerFeedbackAlerts';
import { Switch } from '../ui/Switch';
import { useToast } from '../ui/Toast';

/**
 * Settings → Emails to you: the two emails ReviewSail sends the host, each
 * with a switch and one line on what it is for. The address is named once.
 * Sending health shows only when something is wrong.
 */
export function EmailsToYou() {
  const { session } = useAuth();
  const email = session?.user?.email;
  return (
    <div className="bg-card rounded-2xl border border-line shadow-sm p-4 sm:p-6">
      <div className="flex items-center space-x-3">
        <div className="p-2 bg-brand-50 rounded-xl">
          <Mail className="h-5 w-5 text-brand-600" />
        </div>
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-ink">Emails to you</h2>
          <p className="text-xs text-ink-muted">
            {email ? <>Sent to <span className="break-all text-ink">{email}</span>, your sign-in email. </> : null}
            Guests never get these.
          </p>
        </div>
      </div>
      <div className="mt-2 divide-y divide-line">
        <OwnerFeedbackAlerts />
        <SummaryEmail />
      </div>
    </div>
  );
}

function SummaryEmail() {
  const { digestSetting, updateDigestSetting } = useReviewSail();
  const { toast } = useToast();
  const id = useId();
  const [enabled, setEnabled] = useState(digestSetting?.enabled ?? true);
  const [frequency, setFrequency] = useState<'weekly' | 'monthly'>(digestSetting?.frequency ?? 'weekly');
  useEffect(() => {
    setEnabled(digestSetting?.enabled ?? true);
    setFrequency(digestSetting?.frequency ?? 'weekly');
  }, [digestSetting]);

  const change = async (nextEnabled: boolean, nextFrequency = frequency) => {
    const previous = { enabled, frequency };
    setEnabled(nextEnabled);
    setFrequency(nextFrequency);
    try {
      await updateDigestSetting(nextFrequency, nextEnabled);
    } catch (err: any) {
      // A failed write must not leave the switch showing a value the database doesn't hold.
      setEnabled(previous.enabled);
      setFrequency(previous.frequency);
      toast.error(err?.message || "Couldn't save your summary email setting. Try again.");
    }
  };

  return (
    <section aria-labelledby={`${id}-title`} className="flex items-start justify-between gap-4 py-4">
      <div className="min-w-0">
        <h3 id={`${id}-title`} className="text-sm font-semibold text-ink">Summary email</h3>
        <p id={`${id}-what`} className="mt-0.5 text-sm text-ink-muted">How guests rated their stays, for each property.</p>
        {enabled && (
          <div role="group" aria-label="How often" className="mt-2.5 inline-flex rounded-lg border border-line p-0.5">
            {(['weekly', 'monthly'] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={frequency === value}
                onClick={() => { if (frequency !== value) void change(true, value); }}
                className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors pointer-coarse:min-h-11 ${
                  frequency === value ? 'bg-brand-600 text-white' : 'text-ink-muted hover:text-ink'
                }`}
              >
                {value === 'weekly' ? 'Weekly' : 'Monthly'}
              </button>
            ))}
          </div>
        )}
      </div>
      <Switch checked={enabled} onChange={(next) => void change(next)} labelledBy={`${id}-title`} describedBy={`${id}-what`} className="mt-0.5" />
    </section>
  );
}
