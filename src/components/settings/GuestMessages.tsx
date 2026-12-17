import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Mail, MessageCircle, MessageSquare, Pencil } from 'lucide-react';
import type { Location } from '../../context/ReviewSailContext';
import { analyzeSms, previewSms } from '../../lib/smsSegments';
import { unknownCheckinPlaceholders } from '../../lib/checkinWording';
import { wordingProblem } from '../../lib/hostWording';
import { limitNotice, type SendingLimits } from '../../lib/sendingLimits';
import { Notice } from '../ui/Notice';
import { useToast } from '../ui/Toast';
import { textsNeedPlan } from './SenderNameField';
import {
  BUTTON_LABEL, EMAIL_WORDING, inviteEmailWords, inviteSubject, publicReviewUrl, secondTextTemplate,
} from '../../../supabase/functions/process-reviews/inviteEmail';
import {
  CHECKIN_WORDING, checkinText, composeText, fillCheckin, isStandardText, MAX_SEGMENTS, ownCheckinWording, REVIEWSAIL_SENDER,
  sayWhichProperty, standardText, textSender,
} from '../../../supabase/functions/process-reviews/textRules';

/**
 * Settings → Messages: what a guest gets, in the order they get it, shown filled
 * in for an example guest. Each message opens for editing on its own, and the
 * character count and help show only while editing, or when a text runs long.
 */

export type MessageKey = 'checkin' | 'email' | 'text' | 'second';
export type MessageDraft = { key: MessageKey; text: string };
type Saved = { checkinText?: string; templateText?: string; smsTemplateText?: string; smsReminderText?: string };

const FIELD: Record<MessageKey, keyof Saved> = {
  checkin: 'checkinText', email: 'templateText', text: 'smsTemplateText', second: 'smsReminderText',
};

const asksForReview = (p: Location) => !!publicReviewUrl(p.googlePlaceUrl);

/** The wording as it is sent: an older standard wording shows as today's. */
export function savedWording(p: Location, key: MessageKey): string {
  switch (key) {
    case 'checkin': return p.checkinText || CHECKIN_WORDING;
    case 'email': return p.templateText || '';
    case 'text': return !p.smsTemplateText || isStandardText(p.smsTemplateText) ? standardText('initial', 'en') : p.smsTemplateText;
    case 'second': return secondTextTemplate(p.smsReminderText || '', asksForReview(p));
  }
}

/** Today's standard wording. For texts it is the one guests with a Swedish number get in Swedish. */
function standardWording(key: MessageKey, google: boolean): string {
  switch (key) {
    case 'checkin': return CHECKIN_WORDING;
    case 'email': return EMAIL_WORDING;
    case 'text': return standardText('initial', 'en');
    case 'second': return standardText(google ? 'google' : 'reminder', 'en');
  }
}

// The example guest, and links as a text carries them (process-reviews/guestLinks.ts).
const GUEST = { firstName: 'Anna', lastName: 'Berg' };
const LINK = {
  review: 'reviewsail.com/r/K7pQ2xMa9Z',
  help: 'reviewsail.com/r/C2mX7aTe5J',
  google: 'reviewsail.com/r/G4wN8tRb2H',
  stop: 'reviewsail.com/r/S9dV3kPq6M',
};
const LINK_PATTERN = /(reviewsail\.com\/r\/[A-Za-z0-9]{10})/;

type Question = 'arrival' | 'first_night' | 'general';

/** When each check-in schedule sends, and the question its message asks. */
const CHECKIN_WHEN = {
  arrival: ['Arrival day, 2 hours after check-in', 'arrival'],
  day2: ['The day after arrival, around noon', 'first_night'],
  both: ['Arrival day and the next day', 'arrival'],
  legacy: ['During the stay', 'general'],
} as const;

type Props = {
  property: Location;
  draft: MessageDraft | null;
  onDraftChange: (draft: MessageDraft | null) => void;
  onSave: (changes: Saved) => Promise<void>;
  /** Opens Settings → Property, where check-ins and channels are turned on. */
  onOpenLocations: () => void;
  /** On the paid plan, which texts need. */
  paid: boolean;
  limits?: SendingLimits | null;
};

export function GuestMessages({ property, draft, onDraftChange, onSave, onOpenLocations, paid, limits }: Props) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const google = asksForReview(property);
  const locationName = property.name || 'your property';
  const approval = property.senderApproval;
  const sender = textSender({
    name: property.name, sms_sender_name: property.smsSenderName,
    sender_approvals: approval && { sender_name: approval.senderName, property_name: approval.propertyName, state: approval.state },
  });
  const limit = limitNotice(limits);
  // With both off nothing is sent, but the wording stays there to read and change.
  const noChannels = property.enableSms === false && property.enableEmail === false;
  const smsOn = property.enableSms !== false || noChannels;
  const emailOn = property.enableEmail !== false || noChannels;
  const checkinsOn = property.midstayEnabled ?? true;
  const [checkinWhen, question] = CHECKIN_WHEN[property.checkinSchedule ?? 'legacy'];

  /** What the host is looking at: their unsaved draft while editing, else the saved wording. */
  const wording = (key: MessageKey) => (draft?.key === key ? draft.text : savedWording(property, key));
  const shown = (key: MessageKey) => wording(key).trim() || standardWording(key, google);

  const open = (key: MessageKey) => {
    if (draft?.key === key) return;
    if (draft && draft.text !== savedWording(property, draft.key)
      && !window.confirm('Discard the changes you haven’t saved?')) return;
    onDraftChange({ key, text: savedWording(property, key) });
  };

  // Counted as sent: with the property's name in front while ReviewSail is the
  // sender, and for the check-in its question, the link to the host and the stop line.
  const namesProperty = (template: string) =>
    (sender === REVIEWSAIL_SENDER && !template.includes('{locationName}') ? `{locationName}: ${template}` : template);
  const meterFor = (key: MessageKey) => namesProperty(key === 'checkin'
    ? `${wording('checkin').replace(/{question}/g, 'How was your first night?')} {helpLink} Stop texts via the link`
    : wording(key));
  /** Why the open message can't be saved, or null. */
  const problem = draft && wordingProblem({
    text: draft.text, channel: draft.key === 'email' ? 'email' : 'text',
    asSent: smsOn ? previewSms(meterFor(draft.key), { locationName: property.name || undefined }) : undefined,
  });

  const save = async () => {
    if (!draft) return;
    if (problem) {
      toast.error(problem);
      return;
    }
    if (draft.key === 'checkin') {
      const unknown = unknownCheckinPlaceholders(draft.text);
      if (unknown.length) {
        toast.error(`The check-in can only use {firstName}, {locationName} and {question}. Remove ${unknown.join(', ')}.`);
        return;
      }
    }
    setSaving(true);
    try {
      await onSave({ [FIELD[draft.key]]: draft.text });
      onDraftChange(null);
      toast.success('Message saved.');
    } catch (err: any) {
      toast.error(err?.message || "Couldn't save the message. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const editorFor = (key: MessageKey, extra: { tokens: Token[]; linkName?: string; meter?: string; help?: string; swedish?: boolean }) => ({
    open: draft?.key === key,
    onOpen: () => open(key),
    editLabel: `Edit ${NAMES[key](google)}`,
    editor: draft?.key === key ? (
      <Editor
        name={NAMES[key](google)}
        value={draft.text}
        setValue={(text) => onDraftChange({ key, text })}
        tokens={extra.tokens}
        linkName={extra.linkName}
        meter={extra.meter}
        locationName={property.name}
        help={extra.help}
        swedish={extra.swedish}
        problem={problem}
        standard={standardWording(key, google)}
        saving={saving}
        onSave={save}
        onCancel={() => onDraftChange(null)}
      />
    ) : null,
  });

  // The texts as sent: standard wording as it is, the host's own wording with the link added after it.
  const checkinOwn = ownCheckinWording(shown('checkin'));
  const checkinPreview = sayWhichProperty(checkinOwn
    ? checkinText({ own: checkinOwn, language: 'en', ...GUEST, locationName, question, link: LINK.help })
    : composeText({ kind: 'checkin', stored: null, language: 'en', ...GUEST, locationName, question, reviewLink: LINK.help }),
  sender, locationName);
  const textPreview = (key: 'text' | 'second') => sayWhichProperty(composeText({
    kind: key === 'text' ? 'initial' : google ? 'google' : 'reminder',
    stored: shown(key), language: 'en', ...GUEST, locationName,
    reviewLink: google && key === 'second' ? LINK.google : LINK.review, stopLink: LINK.stop,
  }), sender, locationName);

  return (
    <div className="bg-card rounded-2xl border border-line shadow-sm p-4 sm:p-6 space-y-6">
      <div className="flex items-center space-x-3">
        <div className="p-2 bg-brand-50 rounded-xl">
          <MessageSquare className="h-5 w-5 text-brand-600" />
        </div>
        <div>
          <h2 className="text-lg font-bold text-ink">Messages guests get</h2>
          <p className="text-xs text-ink-muted">Anna is an example guest.</p>
        </div>
      </div>

      {noChannels && (
        <p className="rounded-xl bg-caution-soft px-3 py-2 text-sm text-caution">
          Email and texts are both off, so guests get no messages.{' '}
          <button type="button" onClick={onOpenLocations} className="relative font-semibold underline after:absolute after:-inset-3">Turn them on</button>
        </p>
      )}

      {limit && <Notice tone="caution" title={limit.title}>{limit.description}</Notice>}
      {!paid && property.enableSms !== false && (
        <p className="rounded-xl bg-caution-soft px-3 py-2 text-sm text-caution">{textsNeedPlan(property.enableEmail !== false)}</p>
      )}

      <ol className="space-y-0">
        <Step
          n={1}
          title="Check-in"
          when={checkinsOn ? checkinWhen : (
            <>Off · <button type="button" onClick={onOpenLocations} className="relative font-medium text-brand-700 hover:underline after:absolute after:-inset-3">Turn on in Property</button></>
          )}
          muted={!checkinsOn}
        >
          <Channel
            label={smsOn ? sender : 'Email'}
            icon={smsOn ? 'text' : 'email'}
            meter={smsOn ? meterFor('checkin') : undefined}
            locationName={property.name}
            {...editorFor('checkin', {
              tokens: ['firstName', 'locationName', 'question'],
              meter: smsOn ? meterFor('checkin') : undefined,
              help: 'ReviewSail adds the link to reach you.',
              swedish: true,
            })}
          >
            {smsOn ? <TextBubble text={checkinPreview} /> : <CheckinEmail words={checkinOwn} locationName={locationName} question={question} />}
          </Channel>
        </Step>

        <Step n={2} title="How was your stay?" when="3 hours after checkout">
          {smsOn && (
            <Channel
              label={sender}
              icon="text"
              meter={meterFor('text')}
              locationName={property.name}
              {...editorFor('text', { tokens: ['firstName', 'lastName', 'locationName', 'reviewLink'], meter: meterFor('text'), swedish: true })}
            >
              <TextBubble text={textPreview('text')} />
            </Channel>
          )}
          {smsOn && emailOn && <Or>or, if a text can’t go</Or>}
          {emailOn && (
            <Channel
              label="Email"
              icon="email"
              {...editorFor('email', { tokens: ['firstName', 'lastName', 'locationName', 'reviewLink'] })}
            >
              <InviteEmail template={shown('email')} locationName={locationName} />
            </Channel>
          )}
        </Step>

        <Step
          n={3}
          title={google ? 'Google review request' : 'Reminder'}
          when={google ? 'The next morning, if they haven’t opened Google' : '3 days later, if they haven’t answered'}
          last
        >
          {emailOn && (
            <p className="flex max-w-lg items-center gap-1.5 text-xs font-medium text-ink-muted">
              <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {google ? '“Help the next guest” email, with a Google Maps button' : 'The email above, again'}
            </p>
          )}
          {smsOn && emailOn && <Or>or, if an email can’t go</Or>}
          {smsOn && (
            <Channel
              label={sender}
              icon="text"
              meter={meterFor('second')}
              locationName={property.name}
              {...editorFor('second', {
                tokens: ['firstName', 'locationName', 'reviewLink'],
                linkName: google ? 'Google Maps link' : undefined,
                meter: meterFor('second'),
                swedish: true,
              })}
            >
              <TextBubble text={textPreview('second')} />
            </Channel>
          )}
        </Step>
      </ol>
    </div>
  );
}

/** Each message's name, as its field and its Edit button say it. */
const NAMES: Record<MessageKey, (google: boolean) => string> = {
  checkin: () => 'Check-in message',
  email: () => '“How was your stay?” email',
  text: () => '“How was your stay?” text',
  second: (google) => (google ? 'Google review text' : 'Reminder text'),
};

/** One point on the guest's way through the stay, numbered in order. */
function Step({ n, title, when, muted, last, children }: {
  n: number; title: string; when: ReactNode; muted?: boolean; last?: boolean; children: ReactNode;
}) {
  return (
    <li className={`grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-3 sm:gap-x-4 ${last ? '' : 'pb-8'}`}>
      <div aria-hidden="true" className="flex flex-col items-center">
        <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${muted ? 'bg-muted text-ink-faint' : 'bg-brand-50 text-brand-700'}`}>
          {n}
        </span>
        {!last && <span className="mt-2 w-px flex-1 bg-line" />}
      </div>
      <section aria-label={title} className="min-w-0 space-y-3">
        <div className="sm:flex sm:items-baseline sm:gap-1.5">
          <h3 className={`text-base font-semibold leading-6 ${muted ? 'text-ink-muted' : 'text-ink'}`}>{title}</h3>
          <span aria-hidden="true" className="hidden text-ink-faint sm:inline">·</span>
          <p className="text-sm text-ink-muted">{when}</p>
        </div>
        <div className={`space-y-4 ${muted ? 'opacity-70' : ''}`}>{children}</div>
      </section>
    </li>
  );
}

/** One way a message reaches the guest: who it is from, as the phone shows it, and what it says. */
function Channel({ label, icon, editLabel, meter, locationName, open, onOpen, editor, children }: {
  label: string; icon: 'text' | 'email'; editLabel: string; meter?: string; locationName?: string;
  open: boolean; onOpen: () => void; editor: ReactNode; children: ReactNode;
}) {
  const Icon = icon === 'text' ? MessageCircle : Mail;
  // While closed, only a text that runs long says anything about its length.
  const segments = meter && !open ? analyzeSms(previewSms(meter, { locationName: locationName || 'Seaside Inn' })).segments : 0;
  return (
    <div className="max-w-lg space-y-2">
      <div className="flex items-center justify-between gap-3">
        <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-ink-muted">
          <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {icon === 'text' && <span className="sr-only">Text from </span>}
          <span className="truncate">{label}</span>
        </span>
        {!open && (
          <button type="button" onClick={onOpen} aria-label={editLabel}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line px-2.5 py-1 text-xs font-medium text-ink-muted hover:border-brand-500 hover:text-brand-700 pointer-coarse:min-h-11">
            <Pencil className="h-3 w-3" aria-hidden="true" />
            Edit
          </button>
        )}
      </div>
      {children}
      {segments > 1 && (
        <p className="w-fit rounded-full bg-caution-soft px-2 py-0.5 text-[11px] font-semibold text-caution">
          Counts as {segments} texts
        </p>
      )}
      {editor}
    </div>
  );
}

/** Between the message a guest gets and the one they get instead. */
function Or({ children }: { children: ReactNode }) {
  return (
    <p className="flex max-w-lg items-center gap-3 text-xs text-ink-faint before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
      {children}
    </p>
  );
}

/** Text with the shortened links shown as links. */
function WithLinks({ text }: { text: string }) {
  return (
    <>
      {text.split(LINK_PATTERN).map((part, i) =>
        i % 2 ? <span key={i} className="text-brand-700 underline decoration-brand-300 underline-offset-2">{part}</span> : part)}
    </>
  );
}

/** A text as it shows on the guest's phone. */
function TextBubble({ text }: { text: string }) {
  return (
    <div className="whitespace-pre-line break-words rounded-2xl rounded-bl-md bg-muted px-3.5 py-2.5 text-sm leading-relaxed text-ink">
      <WithLinks text={text} />
    </div>
  );
}

function EmailCard({ subject, children }: { subject: string; children: ReactNode }) {
  return (
    <div className="space-y-2.5 rounded-xl border border-line bg-canvas px-4 py-3 text-sm leading-relaxed text-ink">
      <p className="font-semibold">{subject}</p>
      {children}
    </div>
  );
}

function EmailButton({ label }: { label: string }) {
  return <span className="inline-block rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white">{label}</span>;
}

/** Paragraphs as the email sets them; a mid-sentence link reads "this link". */
function Paragraphs({ text, className }: { text: string; className?: string }) {
  return (
    <>
      {text.split(/\n{2,}/).filter(Boolean).map((block, i) => (
        <p key={i} className={`whitespace-pre-line break-words ${className ?? ''}`}>
          {block.split('{reviewLink}').map((part, j) => (
            <span key={j}>{j > 0 && <span className="text-brand-700 underline">this link</span>}{part}</span>
          ))}
        </p>
      ))}
    </>
  );
}

/** The "How was your stay?" email: the host's words, the button, and the sign-off. */
function InviteEmail({ template, locationName }: { template: string; locationName: string }) {
  const { intro, signOff } = inviteEmailWords(template, { ...GUEST, locationName });
  return (
    <EmailCard subject={inviteSubject()}>
      <Paragraphs text={intro} />
      <EmailButton label={BUTTON_LABEL} />
      <Paragraphs text={signOff} className="text-ink-muted" />
    </EmailCard>
  );
}

/** The check-in by email: the host's own words, or the standard greeting, question and offer. */
function CheckinEmail({ words, locationName, question }: { words: string | null; locationName: string; question: Question }) {
  const fill = (wording: string) => fillCheckin(wording, { ...GUEST, locationName, question });
  const body = words
    ? fill(words)
    : `Hi ${GUEST.firstName},\n\n${fill('{question}')}\n\nIf you need anything at ${locationName}, your host is a tap away.`;
  return (
    <EmailCard subject="How’s your stay?">
      <Paragraphs text={body} />
      <EmailButton label="Message your host" />
    </EmailCard>
  );
}

type Token = 'firstName' | 'lastName' | 'locationName' | 'reviewLink' | 'question';

/** The open message: its wording, the details to add, and what it costs as a text. */
function Editor({ name, value, setValue, tokens, linkName, meter, locationName, help, swedish, problem, standard, saving, onSave, onCancel }: {
  name: string; value: string; setValue: (next: string) => void; tokens: Token[]; linkName?: string;
  meter?: string; locationName?: string; help?: string; swedish?: boolean; problem?: string | null; standard: string; saving: boolean;
  onSave: () => void; onCancel: () => void;
}) {
  const isStandard = !value.trim() || value === standard;
  // Standard wording goes to Swedish numbers in Swedish; the host's own is never translated.
  const notes = [help, swedish && (isStandard
    ? 'Guests with a Swedish number get this in Swedish.'
    : 'Your own wording is sent as written, also to Swedish numbers.')].filter(Boolean).join(' ');
  const field = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: 'nearest' });
    field.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div ref={box} className="space-y-2 rounded-xl border border-brand-200 bg-canvas p-3">
      <textarea
        ref={field}
        aria-label={name}
        aria-describedby={`${id}-help`}
        aria-invalid={!!problem || undefined}
        rows={4}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="w-full [field-sizing:content] min-h-24 rounded-xl border-line shadow-sm focus:border-brand-500 focus:ring-brand-500 text-sm py-2.5 px-3 border bg-card resize-y"
      />
      <InsertFields field={field} name={name} tokens={tokens} linkName={linkName} value={value} setValue={setValue} />
      <div id={`${id}-help`} className="space-y-0.5">
        {problem && <p className="text-xs font-medium text-critical">{problem}</p>}
        {meter !== undefined && <SmsMeter template={meter} locationName={locationName} />}
        {notes && <p className="text-[11px] text-ink-faint">{notes}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button type="button" onClick={onSave} disabled={saving}
          className="bg-brand-600 text-white text-sm font-semibold py-2 px-4 rounded-xl hover:bg-brand-700 transition-colors disabled:opacity-60 pointer-coarse:min-h-11">
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button type="button" onClick={onCancel}
          className="bg-card text-ink text-sm font-semibold py-2 px-4 rounded-xl border border-line hover:bg-canvas transition-colors pointer-coarse:min-h-11">
          Cancel
        </button>
        {value !== standard && (
          <button type="button" onClick={() => { setValue(standard); field.current?.focus(); }}
            className="ml-auto text-xs font-medium text-brand-700 hover:underline pointer-coarse:min-h-11">
            Use standard wording
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * SMS is billed per segment, and a single non-GSM-7 character (emoji, curly
 * apostrophe, em-dash) more than halves the segment size. Neither is visible
 * while typing, so show both live — measured against rendered values, since
 * {reviewLink} is 12 characters here but ~60 in the real message.
 */
function SmsMeter({ template, locationName }: { template: string; locationName?: string }) {
  const rendered = previewSms(template, { locationName: locationName || 'Seaside Inn' });
  const { units, segments, remaining, offendingCharacter } = analyzeSms(rendered);

  if (!template.trim()) return null;

  const overOneSegment = segments > 1;
  const tone = offendingCharacter || overOneSegment ? 'text-caution' : 'text-ink-faint';

  if (segments > MAX_SEGMENTS) {
    return <p className="text-[11px] text-critical"><span className="font-semibold">Too long</span> &middot; {units} characters as sent</p>;
  }
  return (
    <p className={`text-[11px] ${tone}`}>
      {overOneSegment
        ? <><span className="font-semibold">Counts as {segments} texts</span>, so it costs twice as much to send &middot; {units} characters</>
        : <><span className="font-semibold">One text</span> &middot; {units} of {units + remaining} characters</>}
      {offendingCharacter && <> &middot; &ldquo;{offendingCharacter}&rdquo; makes a text hold 70 characters, not 160.</>}
    </p>
  );
}

const FIELD_NAMES: Record<Token, string> = {
  firstName: 'First name',
  lastName: 'Last name',
  locationName: 'Property name',
  reviewLink: 'Review link',
  question: 'Check-in question',
};

/**
 * Plain buttons for the details ReviewSail fills in, rather than a list of
 * {codeWords} to type. Each puts its code word where the cursor is.
 */
function InsertFields({ field, name, tokens, linkName, value, setValue }: {
  field: React.RefObject<HTMLTextAreaElement | null>; name: string; tokens: Token[]; linkName?: string;
  value: string; setValue: (next: string) => void;
}) {
  const insert = (token: Token) => {
    const el = field.current;
    const text = `{${token}}`;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    setValue(value.slice(0, start) + text + value.slice(end));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(start + text.length, start + text.length); });
  };
  return (
    <div role="group" aria-label={`Add to ${name}`} className="flex flex-wrap items-center gap-1.5">
      <span className="text-[11px] text-ink-faint">Add:</span>
      {tokens.map(token => (
        <button key={token} type="button" onClick={() => insert(token)}
          className="rounded-full border border-line bg-card px-2 py-0.5 text-[11px] font-medium text-ink-muted hover:border-brand-500 hover:text-brand-700 pointer-coarse:min-h-11">
          {token === 'reviewLink' && linkName ? linkName : FIELD_NAMES[token]}
        </button>
      ))}
    </div>
  );
}
