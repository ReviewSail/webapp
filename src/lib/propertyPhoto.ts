import { supabase } from '../integrations/supabase/client';

/** One public photo per property; the database keeps only its path. */
const BUCKET = 'property-photos';
const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp'];
export const PHOTO_ACCEPT = ACCEPTED.join(',');

const RATIO = 3 / 2;
const MAX_WIDTH = 1600;

/** The middle 3:2 slice of a photo, and the size to save it at (never larger). */
export function photoCrop(width: number, height: number) {
  const wide = width / height > RATIO;
  const sw = wide ? Math.round(height * RATIO) : width;
  const sh = wide ? height : Math.round(width / RATIO);
  const outWidth = Math.min(MAX_WIDTH, sw);
  return {
    sx: Math.round((width - sw) / 2),
    sy: Math.round((height - sh) / 2),
    sw,
    sh,
    width: outWidth,
    height: Math.round((outWidth * sh) / sw),
  };
}

const unreadable = () => new Error('We couldn’t open that photo. Try a different one.');

/** Crops and shrinks on the host's device, so guests never download a huge file. */
export async function preparePropertyPhoto(file: File): Promise<Blob> {
  if (!ACCEPTED.includes(file.type)) throw new Error('Choose a JPG, PNG or WebP photo.');
  // `from-image` keeps phone photos the right way up.
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => {
    throw unreadable();
  });
  try {
    const crop = photoCrop(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = crop.width;
    canvas.height = crop.height;
    const context = canvas.getContext('2d');
    if (!context) throw unreadable();
    context.drawImage(bitmap, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, crop.width, crop.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(blob => (blob ? resolve(blob) : reject(unreadable())), 'image/jpeg', 0.82));
  } finally {
    bitmap.close();
  }
}

export function propertyPhotoUrl(path: string | null | undefined): string | undefined {
  return path ? supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl : undefined;
}

// A leftover file costs a little storage and nothing else, so failing to remove
// one must not turn a successful change into an error.
const discard = async (path: string) => {
  try {
    await supabase.storage.from(BUCKET).remove([path]);
  } catch (error) {
    console.error('Could not remove an old property photo', error);
  }
};

const setPath = async (locationId: string, path: string | null) => {
  // `.single()` turns "no row was allowed to change" into an error instead of silence.
  const { error } = await supabase.from('locations').update({ photo_path: path })
    .eq('id', locationId).select('id').single();
  if (error) throw error;
};

export async function savePropertyPhoto(locationId: string, previousPath: string | null | undefined, photo: Blob) {
  // A new name every time, so no browser or mail app keeps showing the old one.
  const path = `${locationId}/${crypto.randomUUID()}.jpg`;
  const { error } = await supabase.storage.from(BUCKET)
    .upload(path, photo, { contentType: 'image/jpeg', cacheControl: '31536000' });
  if (error) throw error;
  try {
    await setPath(locationId, path);
  } catch (failure) {
    await discard(path);
    throw failure;
  }
  if (previousPath) await discard(previousPath);
}

export async function deletePropertyPhoto(locationId: string, path: string) {
  await setPath(locationId, null);
  await discard(path);
}
