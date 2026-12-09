/** The placeholders the check-in fills in (see fillCheckin in process-reviews/textRules). */
const CHECKIN_PLACEHOLDERS = ['{firstName}', '{locationName}', '{question}'];

/** Any other {placeholder} a host typed, which guests would see as-is. */
export const unknownCheckinPlaceholders = (wording: string): string[] =>
  [...new Set(wording.match(/{[^{}\s]+}/g) ?? [])].filter(tag => !CHECKIN_PLACEHOLDERS.includes(tag));
