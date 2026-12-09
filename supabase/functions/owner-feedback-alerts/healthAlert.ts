/**
 * Tells the operator when the hourly guest-message run stops, and when it
 * works again. The database decides whether there is anything to say
 * (claim_sending_health_alert_v1); this only words and sends it.
 *
 * It lives in this minute-by-minute worker on purpose: a check inside
 * process-reviews could not report that process-reviews had stopped.
 */

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
type Config = { resendKey?: string; from?: string };
type Kind = 'stopped' | 'recovered';

const stockholmTime = (iso: string): string | null => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Stockholm', hour: '2-digit', minute: '2-digit', hour12: false, day: 'numeric', month: 'short',
  }).formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.hour}:${parts.minute} on ${parts.day} ${parts.month} (Stockholm time)`;
};

export function composeSendingHealthAlert({ kind, since }: { kind: Kind; since: string | null }) {
  const at = since ? stockholmTime(since) : null;
  const copy = kind === 'stopped'
    ? {
        subject: 'Guest messages have stopped sending',
        lines: [
          at ? `The hourly run that sends guest messages last finished at ${at}.`
            : 'The hourly run that sends guest messages has not finished recently.',
          'No guest emails go out until it runs again.',
          'Ask Claude to check the process-reviews logs in Supabase.',
        ],
      }
    : {
        subject: 'Guest messages are sending again',
        lines: [
          at ? `The hourly run finished normally at ${at}.` : 'The hourly run finished normally.',
          'Messages due while it was stopped may have gone out late.',
        ],
      };
  const text = [copy.subject, ...copy.lines].join('\n\n');
  const html = `<!doctype html><html><head><meta charset="utf-8"></head>`
    + `<body style="margin:0;padding:24px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5;color:#111827">`
    + `<div style="max-width:440px;margin:0 auto">`
    + `<p style="margin:0 0 16px;font-size:15px;font-weight:700;color:#0071c2">ReviewSail</p>`
    + `<p style="margin:0 0 12px;font-size:22px;line-height:1.3;font-weight:700">${copy.subject}</p>`
    + copy.lines.map(line => `<p style="margin:0 0 12px">${line}</p>`).join('')
    + `</div></body></html>`;
  return { subject: copy.subject, text, html };
}

export async function sendSendingHealthAlert(config: Config, rpc: Rpc, send: typeof fetch = fetch):
  Promise<'nothing_to_send' | 'sent' | 'not_sent' | 'not_configured' | 'invalid_claim' | 'claim_failed'> {
  if (!config.resendKey || !config.from) return 'not_configured';
  // EGRESS-COST: low — one singleton row, no guest data.
  const claimed = await rpc('claim_sending_health_alert_v1', {});
  if (claimed.error) return 'claim_failed';
  if (claimed.data === null || claimed.data === undefined) return 'nothing_to_send';
  const claim = claimed.data as { token?: string; email?: string; kind?: string; since?: string | null };
  if (!claim.token || !claim.email || !/^\S+@\S+\.\S+$/.test(claim.email)
    || (claim.kind !== 'stopped' && claim.kind !== 'recovered')) return 'invalid_claim';

  let sent = false;
  try {
    const response = await send('https://api.resend.com/emails', {
      method: 'POST', signal: AbortSignal.timeout(10_000),
      headers: {
        Authorization: `Bearer ${config.resendKey}`, 'Content-Type': 'application/json',
        // One email per incident, even if a timeout makes the next minute retry.
        'Idempotency-Key': `sending-health/${claim.kind}/${claim.since ?? 'never'}`,
      },
      body: JSON.stringify({
        from: config.from, to: [claim.email],
        ...composeSendingHealthAlert({ kind: claim.kind, since: claim.since ?? null }),
      }),
    });
    const body = await response.json().catch(() => null);
    sent = response.ok && typeof body?.id === 'string' && body.id.trim() !== '';
  } catch { /* Not sent as far as we know; the idempotency key covers a late success. */ }
  await rpc('finish_sending_health_alert_v1', { p_token: claim.token, p_sent: sent });
  return sent ? 'sent' : 'not_sent';
}
