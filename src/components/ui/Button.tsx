import { forwardRef } from 'react';
import { Loader2, type LucideIcon } from 'lucide-react';
import { cn } from '../../lib/utils';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'dangerOutline' | 'onNavy' | 'onNavyQuiet' | 'onRed';
type Size = 'sm' | 'md' | 'lg';

interface Look {
  variant?: Variant;
  size?: Size;
  /** Stretches to the container. */
  block?: boolean;
  className?: string;
}

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, Look {
  /** Leading icon. Sized automatically — pass the component, not an element. */
  icon?: LucideIcon;
  /** Swaps the icon for a spinner and disables the button. */
  loading?: boolean;
}

/*
 * The one set of buttons, in the shapes of reviewsail.com: semibold, 12px
 * corners (8px on small ones), and a white outlined button beside the blue one.
 * Blue is flat here; the owner chose that over the website's shine.
 *
 *   primary       the one thing to press
 *   secondary     anything else that is a button, Cancel included
 *   ghost         a way around the main button (Back, Not yet)
 *   danger        does something that can't be undone
 *   dangerOutline only opens the confirmation for it
 *   onNavy        the main button on a navy panel or picture, as in the website's pricing
 *   onNavyQuiet   the second one there
 *   onRed         the button on the failed-payment red
 */
const variants: Record<Variant, string> = {
  primary: 'bg-brand-600 text-white hover:bg-[#005ea7] active:bg-[#004f8c]',
  secondary: 'border border-line bg-card text-ink hover:border-brand-300 hover:bg-canvas active:bg-line/60',
  ghost: 'text-brand-700 hover:bg-brand-50 active:bg-brand-100',
  danger: 'bg-critical text-destructive-foreground hover:bg-critical/90 active:bg-critical/80',
  dangerOutline: 'border border-critical/40 bg-card text-critical hover:bg-critical-soft active:bg-critical-soft dark:border-critical/70',
  onNavy: 'bg-[#6fc0f5] text-[#001b45] hover:bg-[#a5d9fb] active:bg-[#a5d9fb] focus-visible:ring-offset-[#00306b]',
  onNavyQuiet: 'border border-[#7fa6d1] bg-[#00306b] text-white hover:bg-[#0a3f82] active:bg-[#0a3f82] focus-visible:ring-offset-[#00306b]',
  onRed: 'bg-white text-[#a3231a] hover:bg-[#fbe4e2] active:bg-[#fbe4e2] focus-visible:ring-offset-[#a3231a]',
};

const sizes: Record<Size, string> = {
  sm: 'h-9 gap-1.5 rounded-lg px-3.5 text-sm',
  md: 'h-10 gap-2 rounded-xl px-4 text-sm',
  lg: 'h-12 gap-2 rounded-xl px-6 text-base',
};

/** The look alone, for a link or a file picker that should be a button to the eye. */
export function buttonClass({ variant = 'primary', size = 'md', block, className }: Look = {}) {
  return cn(
    'inline-flex shrink-0 items-center justify-center whitespace-nowrap font-semibold tracking-[-0.01em] transition-colors pointer-coarse:min-h-11',
    'disabled:pointer-events-none disabled:opacity-50',
    variants[variant],
    sizes[size],
    block && 'w-full',
    className
  );
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant, size, icon: Icon, loading, block, className, children, disabled, ...props },
  ref
) {
  return (
    <button ref={ref} disabled={disabled || loading} className={buttonClass({ variant, size, block, className })} {...props}>
      {loading ? (
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      ) : Icon ? (
        <Icon className="h-4 w-4" aria-hidden="true" />
      ) : null}
      {children}
    </button>
  );
});
