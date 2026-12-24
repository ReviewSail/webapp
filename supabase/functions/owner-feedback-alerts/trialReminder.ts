/**
 * The email a host gets once, three days before their free trial ends, when no
 * card is saved. The database decides who is due (claim_trial_reminder_v1);
 * this only words and sends it.
 */

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
type Config = { resendKey?: string; from?: string; appUrl?: string; supabaseUrl?: string };

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function appOrigin(appUrl?: string): string | null {
  try {
    const url = new URL(appUrl || '');
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') return null;
    return url.origin;
  } catch { return null; }
}

/** The public address of a property's stored picture; nothing for an unexpected path. */
const storedPhotoUrl = (supabaseUrl?: string, path?: string): string | undefined =>
  supabaseUrl && /^[0-9a-f-]{36}\/[a-z0-9-]+\.jpg$/.test(path || '')
    ? `${supabaseUrl.replace(/\/+$/, '')}/storage/v1/object/public/property-photos/${path}`
    : undefined;

/** "Wednesday" and "6 January", from the calendar day the database gives. */
function dayWords(day?: string): { weekday: string; date: string } | null {
  const date = /^\d{4}-\d\d-\d\d$/.test(day || '') ? new Date(`${day}T00:00:00Z`) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  const part = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(date);
  return { weekday: part({ weekday: 'long' }), date: `${part({ day: 'numeric' })} ${part({ month: 'long' })}` };
}

const FONT = `font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif`;
const table = (style: string, rows: string) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;${style}">${rows}</table>`;

/**
 * The host's own property with the message its guests get on top, as on the
 * Overview, then one thing to do. Without a saved picture it is the cottage by
 * the lake. Everything it says is text, so it still works in a mail app that
 * blocks pictures: the picture is then plain blue.
 */
export function composeTrialReminder({ endsOn, property, appUrl, photoUrl }: { endsOn?: string; property?: string; appUrl: string; photoUrl?: string }):
  { subject: string; text: string; html: string } | null {
  const day = dayWords(endsOn);
  if (!day) return null;
  const billingUrl = `${appUrl}/settings?tab=billing`;
  const subject = `Your free trial ends on ${day.weekday} ${day.date}`;
  const lead = `Add a card and your guests${property ? ` at ${property}` : ''} keep getting their messages.`;
  // Must match the price on the marketing site and at checkout.
  const price = '$15 a month after the trial, for all your properties. Cancel anytime.';
  const without = `Without a card, messages to guests stop on ${day.date}. Your account and bookings stay.`;
  const footer = ['This is the only email we send about your trial ending.', 'Questions? Email hello@reviewsail.com.'];
  const unbroken = day.date.replace(' ', '&nbsp;');

  const picture = escapeHtml(photoUrl || `${appUrl}/email/lake-house.jpg`).replace(/'/g, '%27');
  // The words are the sender's own (inviteSubject in process-reviews).
  const message = table('background-color:#f6f8fb;border-radius:18px', '<tr>'
    + `<td width="38" style="padding:13px 0 13px 14px"><img src="${escapeHtml(appUrl)}/email/message.png" width="38" height="38" alt="" style="display:block;border:0"></td>`
    + `<td style="padding:13px 16px 13px 12px;font-size:15px;line-height:1.35;color:#0b1f3a">`
    + `<strong>${escapeHtml(property || 'Your property')}</strong> <span style="color:#5b6b80;font-size:13px">&nbsp;Checkout day</span><br>How was your stay?</td></tr>`);

  return {
    subject,
    text: [subject, lead, `Add a card: ${billingUrl}`, price, without, footer.join('\n')].join('\n\n'),
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
      + `<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"><title>${subject}</title>`
      + `<style>@media (max-width:520px){.picture{height:300px!important}.words{padding:28px 22px 24px!important}.rest{padding:20px 22px 26px!important}.title{font-size:27px!important}.press{display:block!important;text-align:center}}</style></head>`
      + `<body style="margin:0;padding:0;background-color:#e9eff6">`
      + table(`background-color:#e9eff6;${FONT}`, `<tr><td align="center" style="padding:28px 12px 36px">`
        + `<div style="max-width:560px;margin:0 auto;text-align:left">`
        + `<p style="margin:0 0 18px 4px;font-size:20px;font-weight:700;line-height:24px;color:#00306b">`
        + `<img src="${escapeHtml(appUrl)}/email/logo.png" width="131" height="24" alt="ReviewSail" style="display:block;border:0"></p>`
        + table('background-color:#ffffff;border-radius:20px;overflow:hidden',
          `<tr><td class="picture" height="360" valign="bottom" bgcolor="#00306b" style="height:360px;padding:14px;vertical-align:bottom;border-radius:20px 20px 0 0;`
          + `background-color:#00306b;background-image:url('${picture}');background-position:${photoUrl ? 'center' : 'right'};background-size:cover;background-repeat:no-repeat">${message}</td></tr>`
          + `<tr><td class="words" style="padding:34px 36px 30px">`
          + `<h1 class="title" style="margin:0;font-size:32px;line-height:1.16;letter-spacing:-0.8px;font-weight:700;color:#00306b">Your free trial ends on ${day.weekday}&nbsp;${unbroken}</h1>`
          + `<p style="margin:14px 0 26px;font-size:17px;line-height:1.5;color:#33445c">${escapeHtml(lead)}</p>`
          + `<a class="press" href="${escapeHtml(billingUrl)}" style="display:inline-block;background-color:#0071c2;color:#ffffff;text-decoration:none;font-size:17px;font-weight:700;line-height:22px;padding:15px 34px;border-radius:12px">Add a card</a>`
          + `<p style="margin:14px 0 0;font-size:14px;line-height:1.5;color:#5b6b80">${price}</p></td></tr>`
          + `<tr><td class="rest" style="padding:20px 36px 28px;border-top:1px solid #e1e8f0;border-radius:0 0 20px 20px;font-size:15px;line-height:1.55;color:#33445c">${without.replace(day.date, unbroken)}</td></tr>`)
        + `<p style="margin:20px 4px 0;font-size:13px;line-height:1.6;color:#5b6b80">${footer.join('<br>')}</p>`
        + `</div></td></tr>`)
      + `</body></html>`,
  };
}

export async function sendTrialReminder(config: Config, rpc: Rpc, send: typeof fetch = fetch):
  Promise<'nothing_to_send' | 'sent' | 'not_sent' | 'not_configured' | 'invalid_claim' | 'claim_failed'> {
  const appUrl = appOrigin(config.appUrl);
  if (!config.resendKey || !config.from || !appUrl) return 'not_configured';
  // EGRESS-COST: low — at most one reminder, no guest data.
  const claimed = await rpc('claim_trial_reminder_v1', {});
  if (claimed.error) return 'claim_failed';
  if (claimed.data === null || claimed.data === undefined) return 'nothing_to_send';
  const claim = claimed.data as { token?: string; key?: string; email?: string; endsOn?: string; property?: string; photo?: string };
  if (!claim.token) return 'invalid_claim';
  const email = composeTrialReminder({ endsOn: claim.endsOn, property: claim.property, appUrl, photoUrl: storedPhotoUrl(config.supabaseUrl, claim.photo) });
  const readable = !!email && !!claim.key && /^\S+@\S+\.\S+$/.test(claim.email || '');

  let sent = false;
  if (readable) {
    try {
      const response = await send('https://api.resend.com/emails', {
        method: 'POST', signal: AbortSignal.timeout(10_000),
        headers: {
          Authorization: `Bearer ${config.resendKey}`, 'Content-Type': 'application/json',
          // The same key on a retry, so a timeout that did send is not sent again.
          'Idempotency-Key': `trial-reminder/${claim.key}`,
        },
        body: JSON.stringify({ from: config.from.includes('<') ? config.from : `ReviewSail <${config.from}>`, to: [claim.email], ...email }),
      });
      const body = await response.json().catch(() => null);
      sent = response.ok && typeof body?.id === 'string' && body.id.trim() !== '';
    } catch { /* Not sent as far as we know; it is tried again later. */ }
  }
  await rpc('finish_trial_reminder_v1', { p_token: claim.token, p_sent: sent });
  return !readable ? 'invalid_claim' : sent ? 'sent' : 'not_sent';
}
