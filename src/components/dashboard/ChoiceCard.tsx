import { useId, type ReactNode } from 'react';
import { cn } from '../../lib/utils';

/** One answer to a setup question: the whole card is the radio button. */
export function ChoiceCard({ group, title, hint, checked, onChoose }: {
  group: string; title: string; hint: ReactNode; checked: boolean; onChoose: () => void;
}) {
  const id = useId();
  return (
    <label className={cn(
      // Relative keeps the hidden radio inside the card; loose, it made the whole window scroll.
      'relative block cursor-pointer rounded-xl border-2 px-4 py-3.5 transition-colors',
      'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-500 has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-canvas',
      checked ? 'border-brand-700 bg-brand-50' : 'border-line bg-card hover:border-brand-200',
    )}>
      <input type="radio" name={group} className="sr-only" checked={checked} onChange={onChoose}
        aria-labelledby={`${id}-title`} aria-describedby={`${id}-hint`} />
      <span id={`${id}-title`} className="block text-base font-semibold text-ink">{title}</span>
      <span id={`${id}-hint`} className="mt-0.5 block text-sm text-ink-muted">{hint}</span>
    </label>
  );
}
