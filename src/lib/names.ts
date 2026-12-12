/**
 * Signup names every account "My Account" and every person "New Member"
 * (handle_new_auth_user). Neither is a name anyone chose, so the app treats
 * them as not set: the Account tab shows an empty field, and lists show the
 * email instead. The edge functions apply the same rule to their emails.
 */
const SIGNUP_BUSINESS_NAME = 'My Account';
const SIGNUP_PERSON_NAME = 'New Member';

/** Longest name set_my_name / set_business_name accept. */
export const NAME_MAX = 80;

const chosen = (raw: string | null | undefined, placeholder: string): string | null => {
  const name = raw?.trim();
  return name && name !== placeholder ? name : null;
};

/** A person's name, or null if they never set one. */
export const personName = (raw: string | null | undefined) => chosen(raw, SIGNUP_PERSON_NAME);

/** The business (account) name, or null if no one set one. */
export const businessName = (raw: string | null | undefined) => chosen(raw, SIGNUP_BUSINESS_NAME);
