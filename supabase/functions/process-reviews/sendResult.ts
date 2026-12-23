/**
 * How one message's per-channel outcomes are summed up when no channel took
 * it, and what a manual send tells the owner then. Pure, so Vitest covers it.
 */

export type ChannelOutcome = {
  status: 'accepted' | 'failed' | 'skipped' | 'configuration_error';
  reason?: string;
  providerId?: string;
  reused?: boolean;
  recordingFailed?: boolean;
};

export type Channels = { email: ChannelOutcome; sms: ChannelOutcome };

/** What a provider's refusal means for this message, by HTTP status. */
export const refusalReason = (status: number): 'outcome_unknown' | 'provider_unavailable' | 'provider_rejected' =>
  // These can follow acceptance; 409 says this message's key is already in use.
  status >= 500 || status === 408 || status === 409 ? 'outcome_unknown'
    // Too many requests or a used-up quota; a key or sending domain to fix.
    // Not about this message, so the database lets it be tried again.
    : status === 429 || status === 401 || status === 403 ? 'provider_unavailable'
    : 'provider_rejected';

export const unsuccessfulStatus = (channels: Channels): string => {
  const has = (...reasons: string[]) => Object.values(channels).some(channel => reasons.includes(channel.reason || ''));
  return Object.values(channels).some(channel => channel.recordingFailed) ? 'recording_failed'
    : Object.values(channels).some(channel => ['claim_unavailable', 'previous_attempt_requires_review',
      'historical_send_requires_review'].includes(channel.reason || '')) ? 'send_held'
    : has('another_channel_attempted') ? 'sent_other_way'
    : Object.values(channels).some(channel => channel.reason === 'not_eligible') ? 'eligibility_changed'
    : Object.values(channels).some(channel => channel.reason === 'duplicate_recent') ? 'duplicate_skipped'
    // The database refused an owner's 4th test email in 24 hours. Nothing was
    // sent, so this is not a provider problem.
    : Object.values(channels).some(channel => channel.reason === 'test_limit') ? 'test_limit'
    : has('emails_today') ? 'email_limit'
    : has('all_emails_today', 'all_trial_emails_today') ? 'sending_paused'
    : has('provider_unavailable') && !has('outcome_unknown') ? 'try_later'
    : Object.values(channels).some(channel => channel.status === 'failed') ? 'send_failed'
    : Object.values(channels).some(channel => channel.status === 'configuration_error') ? 'configuration_error'
    // The text was not allowed and there was no email to send instead.
    : has('texts_need_paid_plan') ? 'texts_need_plan'
    : has('texts_today', 'texts_month') ? 'text_limit'
    : has('all_texts_today', 'all_texts_month') ? 'texts_paused'
    : has('text_too_long') ? 'text_too_long'
    : 'send_skipped';
};

/** The owner's message for a manual send that was not accepted, by status. */
export const SINGLE_SEND_ERRORS: Record<string, string> = {
  recording_failed: 'A provider may have accepted the message, but recording the result failed. Do not resend; check the provider logs.',
  already_sent: 'This invite was already accepted by a provider. No duplicate was sent. Delivery is not yet confirmed. If the email or phone is wrong, correct it and send again.',
  sent_other_way: 'Nothing more was sent: this invite was already sent, or may have been, to the guest’s other contact.',
  send_held: 'Sending is paused because a previous attempt may already have sent this message, or its safety record is unavailable. Check the provider logs. Recorded attempts are never automatically retried.',
  eligibility_changed: 'Nothing more was sent: this stay, account, channel or guest is no longer eligible. Refresh the page.',
  configuration_error: 'Sending is not configured for the available contact channels.',
  send_skipped: 'Nothing was sent: channels are disabled, contact details are missing, or the phone has opted out.',
  duplicate_skipped: 'Nothing was sent: this guest got the same message for another stay in the last day.',
  // Same words as src/lib/sendOutcome.ts.
  test_limit: 'You’ve sent 3 test emails today. You can send another tomorrow.',
  email_limit: 'Nothing was sent: your account has reached its email limit for 24 hours. Try again tomorrow.',
  text_limit: 'Nothing was sent: your account has reached its text limit, and this guest has no email address to use instead.',
  texts_need_plan: 'Nothing was sent: texts need a paid plan, and this guest has no email address to use instead.',
  sending_paused: 'Nothing was sent: ReviewSail has reached its own limit for today. Try again tomorrow.',
  texts_paused: 'Nothing was sent: texts are paused, and this guest has no email address to use instead.',
  text_too_long: 'Nothing was sent: the text is too long, and this guest has no email address to use instead.',
  try_later: 'Nothing was sent: the sending service isn’t taking messages right now. Try again in an hour.',
  send_failed: 'Provider acceptance could not be confirmed. Check the provider logs before retrying.',
  billing_blocked: 'Nothing was sent: this account needs an active plan.',
  not_due: 'Nothing was sent: this stay has not checked out yet.',
  expired: 'Nothing was sent: this request is outside the sending window.',
  opted_out_skipped: 'Nothing was sent: this guest has opted out.',
  incomplete_data: 'Nothing was sent: this request has incomplete stay or guest data.',
};
