import type { ReactNode } from 'react';
import type { Location } from '../../context/ReviewSailContext';
import type { CheckinChoice } from '../../lib/checkinChoice';
import { checkinPreview, guestTimeline, invitePreview } from '../../lib/guestPreview';
import { LockScreen, MailScreen, ReviewScreen } from './GuestPhone';

/** Beside each setup step: what the answers so far mean for a guest. */
export function SetupPreview({ step, location, name, google, checkin, arrival, timezone, airbnb, action }: {
  step: number; location: Location; name: string; google: boolean; checkin: CheckinChoice;
  arrival: string; timezone: string;
  /** Whether some of the host's guests, or all of them, book on Airbnb. */
  airbnb: 'none' | 'some' | 'all';
  /** Under the message on step 1: emailing it to yourself. */
  action?: ReactNode;
}) {
  const place = name.trim() || 'Your property';
  const quiet = step === 3 && checkin === 'none';
  const nobody = step === 4 && airbnb === 'all';
  const title = step === 1 ? 'After checkout, your guest gets'
    : step === 2 ? 'After rating, your guest sees'
    : step === 3 ? (quiet ? 'During the stay, nothing is sent' : 'During the stay, your guest gets')
    : nobody ? 'Airbnb guests get no messages' : 'What each guest gets, and when';
  const note = quiet ? 'Their first message comes after checkout.'
    : nobody ? 'ReviewSail sends them none. The code you print for your property still works for them.'
    : airbnb !== 'none' ? 'Guests who book on Airbnb don’t get this.' : null;
  // The sender's own order: a text first, email as the backup, and the other way round for the reminder (textRules.channelOrder).
  const channels = step === 4 && !nobody && location.enableSms !== false && location.enableEmail !== false
    ? `Sent by text if we can text their number, otherwise by email.${google ? '' : ' The reminder tries email first.'}` : null;
  return (
    <aside aria-label="What your guest sees" className="setup-preview">
      <p className="text-[15px] font-semibold text-brand-900 dark:text-ink">{title}</p>
      {step === 1 ? <MailScreen mail={invitePreview(location.templateText, place)} place={place} photoUrl={location.photoUrl} />
        : step === 2 ? <ReviewScreen place={place} google={google} />
        : step === 3 && !quiet ? <MailScreen mail={checkinPreview(location.checkinText, place, checkin)} place={place} photoUrl={location.photoUrl} />
        : <LockScreen place={place} messages={quiet || nobody ? [] : guestTimeline({ checkin, google, arrival, timezone })} />}
      {channels && <p className="max-w-[328px] text-[15px] text-ink">{channels}</p>}
      {note && <p className="max-w-[328px] text-[15px] text-ink">{note}</p>}
      {action}
    </aside>
  );
}
