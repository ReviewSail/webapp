/** One tap instead of typing, on the private note only. The Google invitation never changes. */
export const WENT_WELL = ['Very clean', 'Great location', 'Comfy bed', 'Nice and quiet', 'Easy check-in', 'Great amenities', 'Helpful host'];
export const COULD_BE_BETTER = ['Cleanliness', 'Bed', 'Bathroom', 'Wi-Fi', 'Noise', 'Check-in', 'Temperature', 'Kitchen', 'Amenities'];

/** The choices become the first lines of the note, so the host reads them in the inbox as they are. */
export function composeNote(good: string[], better: string[], typed: string): string {
  const picked = [
    good.length ? `Went well: ${good.join(', ')}.` : '',
    better.length ? `Could be better: ${better.join(', ')}.` : '',
  ].filter(Boolean).join('\n');
  return [picked, typed.trim()].filter(Boolean).join('\n\n');
}
