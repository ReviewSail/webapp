import { isValidSenderName, REVIEWSAIL_SENDER, senderNameFor } from '../../../supabase/functions/process-reviews/textRules';
import type { Location } from '../../context/ReviewSailContext';

/** On every plan but the paid one: what happens to the texts. */
export const textsNeedPlan = (emailOn: boolean): string => `Texts start with the paid plan. ${emailOn
  ? 'During the free trial, guests get an email instead, and guests with only a phone number get nothing.'
  : 'Turn on emails, or guests get nothing during the free trial.'}`;

export const senderNameOk = (value: string): boolean => !value.trim() || isValidSenderName(value.trim());

/** Who guests see now, and what has to happen before they see the name in the field. */
function senderNote(typed: string, property: Location | null, paid: boolean): string {
  const until = `Until then, texts come from “${REVIEWSAIL_SENDER}”.`;
  if (!typed) return `Texts come from “${REVIEWSAIL_SENDER}” and name your property. Enter your own sender name if you want one.`;
  if (typed !== (property?.smsSenderName ?? '')) {
    return paid ? `ReviewSail checks “${typed}” before it’s used. ${until}` : `ReviewSail checks “${typed}” once you’re on the paid plan.`;
  }
  const answer = property?.senderApproval;
  // An answer is about one sender name for one property name.
  const state = answer && answer.senderName === typed && answer.propertyName === property?.name ? answer.state : 'waiting';
  if (state === 'approved') {
    return `Guests see “${typed}” as the sender of your texts. Guests can’t reply to a name, so texts link to a page where they can stop them.`;
  }
  if (state === 'refused') {
    return `ReviewSail couldn’t approve “${typed}”, so texts come from “${REVIEWSAIL_SENDER}”. Choose a name that is clearly your property’s own.`;
  }
  return paid ? `Waiting for ReviewSail to approve “${typed}”. ${until}` : `ReviewSail checks “${typed}” once you’re on the paid plan.`;
}

/** The name guests see as the sender of texts, and where ReviewSail's check of it stands. */
export function SenderNameField({ value, onChange, property, paid, emailOn }: {
  value: string; onChange: (next: string) => void; property: Location | null; paid: boolean; emailOn: boolean;
}) {
  const ok = senderNameOk(value);
  return (
    <div>
      {!paid && <p className="mb-4 rounded-xl bg-caution-soft px-3 py-2 text-xs text-caution">{textsNeedPlan(emailOn)}</p>}
      <label htmlFor="sms-sender-name" className="block text-xs font-bold text-ink mb-1">Text sender name</label>
      <input
        id="sms-sender-name"
        type="text"
        maxLength={11}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={`Example: ${senderNameFor(null, property?.name)}`}
        aria-invalid={!ok}
        aria-describedby="sms-sender-name-hint"
        className={`w-full rounded-xl shadow-sm focus:border-brand-500 focus:ring-brand-500 text-sm py-2.5 px-3 border bg-card ${ok ? 'border-line' : 'border-critical'}`}
      />
      <p id="sms-sender-name-hint" className={`text-[11px] mt-1 ${ok ? 'text-ink-faint' : 'text-critical'}`}>
        {ok ? senderNote(value.trim(), property, paid) : 'Use up to 11 plain letters, digits or spaces, with no å, ä or ö.'}
      </p>
    </div>
  );
}
