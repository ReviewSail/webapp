/**
 * Emails ReviewSail about things only it can act on: a sender name to approve,
 * two accounts with the same Google link, and an account, or ReviewSail itself,
 * at a limit. The database decides what is worth telling and how often
 * (claim_operator_notice_v1); this only words and sends it.
 */

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
type Config = { resendKey?: string; from?: string };
export type OperatorNotice = {
  kind?: string;
  hostEmail?: string;
  accountId?: string;
  property?: string;
  locationId?: string;
  sender?: string;
  limit?: string;
  others?: { property?: string; hostEmail?: string }[];
};

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const WAITING = 'Their messages wait until there is room again. A check-in that can’t wait is not sent.';
const BY_EMAIL = 'Their guests get an email instead. A guest with only a phone number gets nothing.';
const LIMITS: Record<string, { words: string; effect: string }> = {
  emails_today: { words: 'emails in 24 hours', effect: WAITING },
  texts_today: { words: 'texts in 24 hours', effect: BY_EMAIL },
  texts_month: { words: 'texts in 30 days', effect: BY_EMAIL },
};

const ALL_WAITING = 'Guests’ messages wait until there is room again. A check-in that can’t wait is not sent.';
const ALL_BY_EMAIL = 'Guests get an email instead. A guest with only a phone number gets nothing.';
const TOMORROW = 'Anyone who asks for one more is told to try again tomorrow.';
/** ReviewSail's own limits, for all accounts together (private.overall_limits). */
const OVERALL: Record<string, { words: string; effect: string }> = {
  all_emails_today: { words: 'guest emails in 24 hours', effect: ALL_WAITING },
  all_trial_emails_today: { words: 'emails for accounts without a paid plan in 24 hours', effect: 'Their messages wait until there is room again. Paying hosts are not affected.' },
  all_texts_today: { words: 'texts in 24 hours', effect: ALL_BY_EMAIL },
  all_texts_month: { words: 'texts in 30 days', effect: ALL_BY_EMAIL },
  all_invites_today: { words: 'team invitations in 24 hours', effect: TOMORROW },
  all_drafts_today: { words: 'reply drafts in 24 hours', effect: TOMORROW },
  all_trial_drafts_today: { words: 'reply drafts for free trials in 24 hours', effect: 'Hosts on a free trial are told to try again tomorrow. Paying hosts are not affected.' },
  all_notes_today: { words: 'app feedback notes in 24 hours', effect: TOMORROW },
};

const named = (place: { property?: string; hostEmail?: string }): string =>
  `“${place.property || 'A property'}”${place.hostEmail ? ` (${place.hostEmail})` : ''}`;

const wordsFor = (notice: OperatorNotice): { subject: string; lines: string[] } | null => {
  const host = notice.hostEmail || 'A host';
  if (notice.kind === 'sender_name' && notice.sender && notice.property) {
    const request = `the sender name “${notice.sender}” for “${notice.property}” (property ${notice.locationId}).`;
    return {
      subject: `Sender name to approve: ${notice.sender}`,
      lines: [
        `${host} wants texts to guests of “${notice.property}” to come from “${notice.sender}”.`,
        'Say yes only if it is clearly this property’s own name, and not a company, bank, delivery service or authority.',
        'Until you answer, this property’s texts come from “ReviewSail”.',
        'To answer, send Claude one of these:',
        `Approve ${request}`,
        `Refuse ${request}`,
      ],
    };
  }
  if (notice.kind === 'same_review_link' && notice.others?.length) {
    return {
      subject: 'Two accounts use the same Google review link',
      lines: [
        `${named(notice)} now uses the same Google review link as ${notice.others.map(named).join(', ')}.`,
        'It may be one host with two accounts, or someone posing as the other.',
        'Neither host has been told, and their messages keep going.',
        `If it looks wrong, ask Claude to look into property ${notice.locationId}.`,
      ],
    };
  }
  const overall = OVERALL[notice.limit || ''];
  if (notice.kind === 'limit_reached' && overall) {
    return {
      subject: 'ReviewSail has reached one of its own limits',
      lines: [
        `All accounts together have used the ${overall.words} that ReviewSail allows.`,
        overall.effect,
        'It may be a busy day, or someone misusing ReviewSail. Ask Claude to check which accounts used the most.',
        'If it is real use, ask Claude to raise the overall limit. For emails, get a bigger email plan first.',
      ],
    };
  }
  const limit = LIMITS[notice.limit || ''];
  if (notice.kind === 'limit_reached' && limit) {
    return {
      subject: 'A host has reached their sending limit',
      lines: [
        `${host} has sent as many ${limit.words} as their account allows.`,
        limit.effect,
        `If this is a real host who needs more, ask Claude to raise the limit for account ${notice.accountId}.`,
      ],
    };
  }
  return null;
};

export const composeOperatorNotice = (notice: OperatorNotice): { subject: string; text: string; html: string } | null => {
  const copy = wordsFor(notice);
  if (!copy) return null;
  return {
    subject: copy.subject,
    text: [copy.subject, ...copy.lines].join('\n\n'),
    html: `<!doctype html><html><head><meta charset="utf-8"></head>`
      + `<body style="margin:0;padding:24px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5;color:#111827">`
      + `<div style="max-width:440px;margin:0 auto">`
      + `<p style="margin:0 0 16px;font-size:15px;font-weight:700;color:#0071c2">ReviewSail</p>`
      + `<p style="margin:0 0 12px;font-size:22px;line-height:1.3;font-weight:700">${escapeHtml(copy.subject)}</p>`
      + copy.lines.map(line => `<p style="margin:0 0 12px">${escapeHtml(line)}</p>`).join('')
      + `</div></body></html>`,
  };
};

export async function sendOperatorNotice(config: Config, rpc: Rpc, send: typeof fetch = fetch):
  Promise<'nothing_to_send' | 'sent' | 'not_sent' | 'not_configured' | 'invalid_claim' | 'claim_failed'> {
  if (!config.resendKey || !config.from) return 'not_configured';
  // EGRESS-COST: low — at most one notice, no guest data.
  const claimed = await rpc('claim_operator_notice_v1', {});
  if (claimed.error) return 'claim_failed';
  if (claimed.data === null || claimed.data === undefined) return 'nothing_to_send';
  const claim = claimed.data as OperatorNotice & { token?: string; key?: string; email?: string };
  if (!claim.token) return 'invalid_claim';
  const email = composeOperatorNotice(claim);
  const readable = !!email && !!claim.key && /^\S+@\S+\.\S+$/.test(claim.email || '');

  let sent = false;
  if (readable) {
    try {
      const response = await send('https://api.resend.com/emails', {
        method: 'POST', signal: AbortSignal.timeout(10_000),
        headers: {
          Authorization: `Bearer ${config.resendKey}`, 'Content-Type': 'application/json',
          // The same key on a retry, so a timeout that did send is not sent again.
          'Idempotency-Key': `operator-notice/${claim.key}`,
        },
        body: JSON.stringify({ from: config.from, to: [claim.email], ...email }),
      });
      const body = await response.json().catch(() => null);
      sent = response.ok && typeof body?.id === 'string' && body.id.trim() !== '';
    } catch { /* Not sent as far as we know; it is tried again later. */ }
  }
  await rpc('finish_operator_notice_v1', { p_token: claim.token, p_sent: sent });
  return !readable ? 'invalid_claim' : sent ? 'sent' : 'not_sent';
}
