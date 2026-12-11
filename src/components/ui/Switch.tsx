/**
 * An on/off switch. While a change is being saved it stays at the confirmed
 * value and is marked busy, so it never shows a state the server hasn't taken.
 * The off track keeps 3:1 contrast with the card in both themes, so "off" is
 * as easy to read as "on".
 */
export function Switch({ checked, onChange, labelledBy, describedBy, disabled, busy }: {
  checked: boolean; onChange: (next: boolean) => void; labelledBy: string; describedBy?: string;
  disabled?: boolean; busy?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      aria-busy={busy || undefined}
      disabled={disabled || busy}
      onClick={() => onChange(!checked)}
      className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors after:absolute after:-inset-3 disabled:cursor-not-allowed disabled:opacity-60 ${checked ? 'bg-brand-600' : 'bg-ink-faint/80'}`}
    >
      <span className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-card shadow-sm transition-transform ${checked ? 'translate-x-4' : ''}`} />
    </button>
  );
}
