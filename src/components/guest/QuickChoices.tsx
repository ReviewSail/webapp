import type { Dispatch, SetStateAction } from 'react';
import {
  Bath, BedDouble, Car, Check, HeartHandshake, KeyRound, MapPin, Moon, Sparkles, Tag, Thermometer, Utensils, Volume2, Waves, Wifi,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '../../lib/utils';

const ICONS: Record<string, LucideIcon> = {
  'Very clean': Sparkles, 'Great location': MapPin, 'Comfy bed': BedDouble, 'Nice and quiet': Moon,
  'Easy check-in': KeyRound, 'Great amenities': Waves, 'Helpful host': HeartHandshake, 'Great value': Tag,
  Cleanliness: Sparkles, Bed: BedDouble, Bathroom: Bath, 'Wi-Fi': Wifi, Noise: Volume2, 'Check-in': KeyRound,
  Temperature: Thermometer, Kitchen: Utensils, Amenities: Waves, Parking: Car,
};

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
      <div className="grid grid-cols-2 gap-2">
        {choices.map(choice => {
          const selected = picked.includes(choice);
          // A tick takes the picture's place, so selecting never moves the words.
          const Icon = selected ? Check : ICONS[choice];
          return (
            <button key={choice} type="button" aria-pressed={selected}
              // Built from the latest list, so two quick taps cannot overwrite each other.
              onClick={() => onChange(current => current.includes(choice)
                ? current.filter(item => item !== choice) : [...current, choice])}
              // Hover styling only where there is a mouse; on a phone it lingers and looks selected.
              className={cn(
                'flex h-12 items-center whitespace-nowrap rounded-xl border text-left font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:opacity-50',
                // Narrow phones get tighter spacing so the longest label still fits on its line.
                'gap-1 px-1.5 text-[11px] min-[360px]:gap-1.5 min-[360px]:px-2 min-[360px]:text-xs min-[375px]:gap-2 min-[375px]:px-3 min-[375px]:text-[13px]',
                selected ? 'border-brand-600 bg-brand-600 text-white shadow-md'
                  : 'border-line bg-background text-ink [@media(hover:hover)]:hover:border-brand-500',
              )}>
              {Icon && <Icon aria-hidden="true" strokeWidth={selected ? 3 : 2}
                className={cn('h-4 w-4 shrink-0', selected ? 'text-white' : 'text-brand-600')} />}
              <span>{choice}</span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
