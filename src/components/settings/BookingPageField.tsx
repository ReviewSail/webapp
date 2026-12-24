import { useEffect, useRef } from 'react';
import { bookingPage } from '../../lib/reviewPages';

/** The property's public Booking.com page, so Review replies can open its reviews. */
export function BookingPageField({ value, onChange, wanted }: {
  value: string;
  onChange: (value: string) => void;
  /** Review replies sent the host here for it. */
  wanted: boolean;
}) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!wanted) return;
    field.current?.scrollIntoView?.({ block: 'center' });
    field.current?.focus({ preventScroll: true });
  }, [wanted]);
  const { problem } = bookingPage(value);
  return (
    <div>
      <label htmlFor="booking-page" className="mb-1 block text-sm font-semibold text-ink">Your page on Booking.com (optional)</label>
      <input ref={field} id="booking-page" type="url" inputMode="url" value={value} onChange={event => onChange(event.target.value)}
        placeholder="https://www.booking.com/hotel/se/your-place.html"
        aria-invalid={!!problem} aria-describedby="booking-page-hint"
        className="w-full rounded-xl border border-line bg-card px-3 py-2.5 text-sm shadow-sm focus:border-brand-500 focus:ring-brand-500" />
      <p id="booking-page-hint" aria-live="polite" className={problem ? 'mt-1.5 text-sm text-critical' : 'mt-1.5 text-xs text-ink-muted'}>
        {problem ?? 'Open your place on booking.com as a guest would, and copy the address at the top. Review replies then opens your reviews directly.'}
      </p>
    </div>
  );
}
