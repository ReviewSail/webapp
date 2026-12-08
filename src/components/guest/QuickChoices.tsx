import type { Dispatch, SetStateAction } from 'react';
import { cn } from '../../lib/utils';

type Props = {
  legend: string;
  choices: string[];
  picked: string[];
  disabled: boolean;
  onChange: Dispatch<SetStateAction<string[]>>;
};

export function QuickChoices({ legend, choices, picked, disabled, onChange }: Props) {
  return (
    <fieldset disabled={disabled}>
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {choices.map(choice => {
          const selected = picked.includes(choice);
          return (
            <button key={choice} type="button" aria-pressed={selected}
              // Built from the latest list, so two quick taps cannot overwrite each other.
              onClick={() => onChange(current => current.includes(choice)
                ? current.filter(item => item !== choice) : [...current, choice])}
              className={cn(
                'min-h-10 whitespace-nowrap rounded-full border px-3.5 text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600 disabled:opacity-50',
                selected ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-background text-ink hover:border-brand-500',
              )}>
              {choice}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
