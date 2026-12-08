import { useState, type ChangeEvent } from 'react';
import { ImagePlus } from 'lucide-react';
import { useReviewSail } from '../../context/ReviewSailContext';

type Props = { property: { id: string; name: string; photoUrl?: string } };

/** The one photo guests see on the review page, the help page and in emails. */
export function PropertyPhotoField({ property }: Props) {
  const { setPropertyPhoto, removePropertyPhoto } = useReviewSail();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (change: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await change();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'We couldn’t save the photo. Please try again.');
    } finally {
      setBusy(false);
    }
  };
  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Emptied so that picking the same file again still counts as a change.
    event.target.value = '';
    if (file) void run(() => setPropertyPhoto(property.id, file));
  };

  return (
    <div>
      <p className="mb-1 text-xs font-bold text-ink">Property photo</p>
      {property.photoUrl && (
        <img src={property.photoUrl} alt={property.name}
          className="mb-2 aspect-[3/2] w-full max-w-sm rounded-xl border border-line object-cover" />
      )}
      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-line bg-canvas px-4 text-sm font-semibold text-ink focus-within:ring-2 focus-within:ring-brand-500 hover:border-brand-500">
          <ImagePlus className="h-4 w-4 text-brand-600" aria-hidden="true" />
          {busy ? 'Saving photo…' : property.photoUrl ? 'Change photo' : 'Add a photo'}
          <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only"
            disabled={busy} onChange={choose} />
        </label>
        {property.photoUrl && (
          <button type="button" disabled={busy} onClick={() => void run(() => removePropertyPhoto(property.id))}
            className="min-h-11 text-sm font-medium text-ink-muted hover:text-critical">
            Remove photo
          </button>
        )}
      </div>
      <p className="mt-1 text-[11px] text-ink-faint">
        Guests see it on your review page and in their emails. A wide photo of the outside works best.
        Anyone with its link can view it.
      </p>
      {error && <p role="alert" className="mt-2 rounded-lg bg-critical-soft p-2.5 text-xs text-critical">{error}</p>}
    </div>
  );
}
