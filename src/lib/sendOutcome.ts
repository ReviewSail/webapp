export type SendOutcome = { success: boolean; error?: string; message?: string; partial?: boolean };

/** Why a channel was passed over, in the host's words; anything else is shown as recorded. */
const PASSED_OVER: Record<string, string> = {
  texts_need_paid_plan: 'texts need a paid plan',
  texts_today: 'text limit for 24 hours reached',
  texts_month: 'text limit for 30 days reached',
  all_texts_today: 'texts are paused',
  all_texts_month: 'texts are paused',
  text_too_long: 'the text was too long',
};

/** Reject HTTP-200 no-ops and legacy mock responses as well as explicit failures. */
export function readSendOutcome(data: unknown, requestId: string): SendOutcome {
  const payload = data as { success?: boolean; error?: string; results?: unknown[] } | null;
  const result = Array.isArray(payload?.results)
    ? payload.results.find(value => (value as { id?: string })?.id === requestId) as {
      status?: string;
      channels?: Record<string, { status?: string; providerId?: string; reason?: string }>;
    } | undefined
    : undefined;
  const accepted = ['email', 'sms'].filter(channel =>
    result?.channels?.[channel]?.status === 'accepted'
      && typeof result.channels[channel].providerId === 'string'
      && !!result.channels[channel].providerId?.trim(),
  );
  if (accepted.length === 0 && Object.values(result?.channels ?? {}).some(channel => channel?.reason === 'test_limit')) {
    return { success: false, error: 'You’ve sent 3 test emails today. You can send another tomorrow.' };
  }
  if (result?.status === 'billing_blocked') return { success: false, error: 'Sending needs an active plan.' };
  if (payload?.success !== true || result?.status !== 'sent' || accepted.length === 0) {
    return {
      success: false,
      error: payload?.error || 'No provider acceptance was confirmed. Check the request and provider logs before retrying.',
    };
  }
  const other = ['email', 'sms'].filter(channel => !accepted.includes(channel))
    .map(channel => {
      const reason = result.channels?.[channel]?.reason || 'not accepted';
      return `${channel === 'sms' ? 'SMS' : 'Email'}: ${PASSED_OVER[reason] ?? reason.replace(/_/g, ' ')}`;
    });
  const partial = ['email', 'sms'].some(channel =>
    ['failed', 'configuration_error'].includes(result.channels?.[channel]?.status || ''),
  );
  return {
    success: true,
    partial,
    message: `Accepted by the provider for ${accepted.map(c => c === 'sms' ? 'SMS' : 'email').join(' and ')}. Delivery is not yet confirmed.${other.length ? ` ${other.join('; ')}.` : ''}`,
  };
}
