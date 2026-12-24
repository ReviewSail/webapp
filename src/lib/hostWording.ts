/**
 * What a host is told about their own words before saving. The database refuses
 * the same things (message_templates_* and locations_* constraints), so this is
 * only the explanation, never the protection.
 */
import { hasContactDetails } from '../../supabase/functions/process-reviews/contentRules';
import { MAX_SEGMENTS } from '../../supabase/functions/process-reviews/textRules';
import { analyzeSms } from './smsSegments';

const NAME_MAX = 80;
const TEXT_MAX = 320;
const EMAIL_MAX = 2000;

const NAME_CONTACT = 'Leave web addresses, email addresses and phone numbers out of the property name. If it’s only a full stop, add a space after it.';
const NAME_LENGTH = `Keep the property name to ${NAME_MAX} characters.`;
const WORDING_CONTACT = 'Take out the web address, email address or phone number. ReviewSail adds the links guests need, and a way to reach you. If it’s only a full stop, add a space after it.';

export const BUSINESS_CONTACT = 'Leave web addresses, email addresses and phone numbers out of the business name. If it’s only a full stop, add a space after it.';

/** Why this business name can't be used, or null. Invites show it to people outside ReviewSail. */
export const businessNameProblem = (name: string): string | null => (hasContactDetails(name) ? BUSINESS_CONTACT : null);

/** Why this property name can't be used, or null. */
export const propertyNameProblem = (name: string): string | null =>
  hasContactDetails(name) ? NAME_CONTACT : name.trim().length > NAME_MAX ? NAME_LENGTH : null;

/** Why this wording can't be saved, or null. `asSent` is the text with an example guest's details and the links in. */
export const wordingProblem = ({ text, channel, asSent }: { text: string; channel: 'text' | 'email'; asSent?: string }): string | null => {
  if (hasContactDetails(text)) return WORDING_CONTACT;
  if (channel === 'email') return text.length > EMAIL_MAX ? 'Keep the email to 2,000 characters.' : null;
  if (text.length > TEXT_MAX) return `Keep this message to ${TEXT_MAX} characters.`;
  const { segments, offendingCharacter } = analyzeSms(asSent ?? '');
  if (segments <= MAX_SEGMENTS) return null;
  return `This counts as ${segments} texts. Shorten it to ${MAX_SEGMENTS} at most.`
    + (offendingCharacter ? ` Taking out “${offendingCharacter}” makes room for more.` : '');
};

const BY_CONSTRAINT: Record<string, string> = {
  locations_name_no_contact_details: NAME_CONTACT,
  locations_name_length: NAME_LENGTH,
  locations_google_link: 'Paste your Google review link. Other websites can’t be used.',
  locations_booking_page: 'Paste the address of your property’s own page on Booking.com.',
  message_templates_no_contact_details: WORDING_CONTACT,
  message_templates_length: 'This message is too long. Shorten it and save again.',
};

/** A refused save in the host's words; anything else as the database said it. */
export const saveProblem = (error: { message?: string } | null | undefined): string => {
  const constraint = Object.keys(BY_CONSTRAINT).find(name => error?.message?.includes(`"${name}"`));
  return constraint ? BY_CONSTRAINT[constraint] : error?.message || 'Couldn’t save that. Try again.';
};
