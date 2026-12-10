import { useState } from 'react';
import { Check, Copy, Link2 } from 'lucide-react';
import { guestLinkPath } from '../../lib/guestLink';

/**
 * The host's guest details link. Pasted into a direct-booking confirmation, it
 * lets the guest add their own stay. The code is a secret: if it gets passed
 * around, the host makes a new one and the old one stops working.
 */
export default function GuestLinkCard({ code, onReset }: { code?: string | null; onReset: () => Promise<void> }) {
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState('');
  const path = guestLinkPath(code);
  if (!path) return null;
  const link = `${window.location.origin}${path}`;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard is blocked in some embedded browsers; the link is on screen.
    }
  };
  const reset = async () => {
    setResetting(true);
    setError('');
    try {
      await onReset();
      setConfirming(false);
    } catch {
      setError('A new link wasn’t made. Only an admin can do this.');
    } finally {
      setResetting(false);
    }
  };
  const quiet = 'inline-flex items-center text-sm font-medium text-brand-700 disabled:opacity-50 pointer-coarse:min-h-11';

  return (
    <div className="bg-card rounded-xl border border-line p-6">
      <h3 className="text-lg font-semibold text-ink mb-1 flex items-center gap-2">
        <Link2 size={20} className="text-brand-500" />
        Guest details link
      </h3>
      <p className="text-sm text-ink-muted">Paste it into your booking confirmations. Guests add their own details, and ReviewSail does the rest.</p>
      <p className="text-sm text-ink-muted mb-4">Only for guests who book with you directly, not through Airbnb or Booking.com.</p>
      <code className="block text-xs text-ink bg-canvas border border-line rounded-lg px-3 py-2 break-all">{link}</code>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="button" onClick={copyLink}
          className="inline-flex items-center gap-2 px-3 py-2 text-sm font-medium text-ink border border-line rounded-lg hover:bg-canvas transition-colors">
          {copied ? <Check size={15} className="text-positive" /> : <Copy size={15} />}
          {copied ? 'Copied' : 'Copy link'}
        </button>
        <a href={link} target="_blank" rel="noreferrer" className={quiet}>Open it</a>
        {!confirming && <button type="button" className={quiet} onClick={() => { setConfirming(true); setError(''); }}>Make a new link</button>}
      </div>
      {confirming && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-canvas p-3 text-sm">
          <span className="text-ink">The old link will stop working.</span>
          <button type="button" disabled={resetting} onClick={reset} className={quiet}>Make new link</button>
          <button type="button" disabled={resetting} onClick={() => setConfirming(false)} className="text-sm text-ink-muted pointer-coarse:min-h-11">Cancel</button>
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-critical">{error}</p>}
    </div>
  );
}
