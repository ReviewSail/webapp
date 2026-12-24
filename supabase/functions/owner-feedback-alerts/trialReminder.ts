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
 * Looks like the Overview: a picture, the deep blue panel and one white button.
 * The picture is the host's own property, or the cottage by the lake, which has
 * our name in its sky. Everything it says is text, so it still works in a mail
 * app that blocks pictures.
 */
export function composeTrialReminder({ endsOn, property, appUrl, photoUrl }: { endsOn?: string; property?: string; appUrl: string; photoUrl?: string }):
  { subject: string; text: string; html: string } | null {
  const day = dayWords(endsOn);
  if (!day) return null;
  const billingUrl = `${appUrl}/settings?tab=billing`;
  const subject = `Your free trial ends on ${day.weekday} ${day.date}`;
  const lead = `Add a card and ReviewSail keeps writing to your guests${property ? ` at ${property}` : ''}.`;
  const choices = [
    // Must match the price on the marketing site and at checkout.
    { title: 'With a card', words: 'It’s $15 a month after the trial, for all your properties. Cancel anytime.' },
    { title: 'Without a card', words: `Messages to guests stop on ${day.date}. Your account and bookings stay.` },
  ];
  const unbroken = day.date.replace(' ', '&nbsp;');
  const footer = ['This is the only email we send about your trial ending.', 'Questions? Email hello@reviewsail.com.'];

  const picture = (src: string, alt: string, corners: string) =>
    `<img src="${escapeHtml(src)}" width="560" alt="${alt}" style="display:block;width:100%;height:auto;border:0;border-radius:${corners}">`;
  const top = photoUrl
    ? `<tr><td style="padding:18px 32px;font-size:20px;font-weight:700;line-height:24px;color:#ffffff">`
      + `<img src="${escapeHtml(appUrl)}/email/logo.png" width="131" height="24" alt="ReviewSail" style="display:block;border:0"></td></tr>`
      + `<tr><td style="padding:0">${picture(photoUrl, '', '0')}</td></tr>`
    : `<tr><td style="padding:0;font-size:22px;font-weight:700;line-height:1.3;color:#ffffff">`
      + `${picture(`${appUrl}/email/lake-house.jpg`, 'ReviewSail', '20px 20px 0 0')}</td></tr>`;

  // Side by side where there is room, one above the other on a phone.
  const choice = ({ title, words }: { title: string; words: string }) =>
    `<div class="choice" style="display:inline-block;width:100%;max-width:248px;vertical-align:top">`
    + `<p style="margin:0;padding:0 16px 22px 0;font-size:15px;line-height:1.5;color:#4a5a70">`
    + `<strong style="display:block;margin:0 0 4px;font-size:16px;color:#0b1f3a">${title}</strong>${words.replace(day.date, unbroken)}</p></div>`;

  return {
    subject,
    text: [subject, lead, `Add a card: ${billingUrl}`, ...choices.map(({ title, words }) => `${title}\n${words}`), footer.join('\n')].join('\n\n'),
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
      + `<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"><title>${subject}</title>`
      + `<style>@media (max-width:520px){.choice{max-width:100%!important}}</style></head>`
      + `<body style="margin:0;padding:0;background-color:#e9eff6">`
      + table(`background-color:#e9eff6;${FONT}`, `<tr><td align="center" style="padding:24px 12px 32px">`
        + `<div style="max-width:560px;margin:0 auto;text-align:left">`
        + table('background-color:#00306b;border-radius:20px;overflow:hidden',
          top
          + `<tr><td style="padding:${photoUrl ? 28 : 20}px 32px 36px;color:#ffffff">`
          + `<h1 style="margin:0;font-size:30px;line-height:1.18;letter-spacing:-0.6px;font-weight:700;color:#ffffff">Your free trial ends on ${day.weekday}&nbsp;${unbroken}</h1>`
          + `<p style="margin:12px 0 24px;font-size:17px;line-height:1.5;color:#d5e6f5">${escapeHtml(lead)}</p>`
          + `<a href="${escapeHtml(billingUrl)}" style="display:inline-block;background-color:#ffffff;color:#00306b;text-decoration:none;font-size:16px;font-weight:700;line-height:20px;padding:15px 28px;border-radius:12px">Add a card</a>`
          + `</td></tr>`
          + `<tr><td style="padding:28px 32px 6px;background-color:#ffffff;border-radius:0 0 20px 20px;font-size:0">${choices.map(choice).join('')}</td></tr>`)
        + `<p style="margin:20px 32px 0;font-size:13px;line-height:1.6;color:#5b6b80">${footer.join('<br>')}</p>`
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
