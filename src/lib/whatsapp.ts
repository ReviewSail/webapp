/** Convert a fully international phone number to the digits-only wa.me format. */
export function toWhatsAppDigits(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  // Require an explicit country code so a local number is never sent to the
  // wrong person or country. Formatting punctuation is okay.
  if (!trimmed.startsWith('+')) return null;
  const digits = trimmed.slice(1).replace(/[^0-9]/g, '');
  return /^[1-9][0-9]{7,14}$/.test(digits) ? digits : null;
}

export function normalizeWhatsAppNumber(value: string): string | null {
  const digits = toWhatsAppDigits(value);
  return digits ? `+${digits}` : null;
}

export function whatsAppHref(phone: string | null | undefined, message?: string): string | null {
  const digits = toWhatsAppDigits(phone);
  if (!digits) return null;
  const query = message?.trim() ? `?text=${encodeURIComponent(message.trim())}` : '';
  return `https://wa.me/${digits}${query}`;
}
