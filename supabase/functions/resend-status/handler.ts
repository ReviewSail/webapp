/**
 * Resend's delivery reports for guest emails: the twin of twilio-status.
 * Resend's "accepted" is not delivery. A bounce comes later, here; recording
 * it lets the next hourly run send the same message by text where the guest
 * can be texted, and shows the owner the email bounced. A spam complaint
 * becomes an opt-out.
 *
 * Read from Resend's webhook docs on 2026-12-09. Resend signs with Svix:
 * HMAC-SHA256 over "<svix-id>.<svix-timestamp>.<raw body>", keyed with the
 * base64 after "whsec_" in the signing secret; svix-signature holds one or
 * more space-separated "v1,<base64>" entries. data.email_id is the id the
 * send call returned, which process-reviews keeps as provider_id.
 */

/** What message_send_attempts.delivery_status says for an email. */
export type EmailDelivery = 'delayed' | 'delivered' | 'complained' | 'undelivered' | 'failed';

export type DeliveryReport = {
  emailId: string;
  status: EmailDelivery;
  /** What went wrong, for delivery_error; null when nothing did. */
  error: string | null;
  /** The guest's address as Resend reported it, for an opt-out. */
  address: string | null;
};

/**
 * Resend's events that say whether a guest got an email. "undelivered" and
 * "failed" are the words claim_message_send and select_due_guest_messages
 * already read as "did not reach the guest", for texts and email alike.
 * email.bounced is documented as a permanent rejection; any bounce that does
 * arrive as one did not reach the guest either.
 */
const REPORTED: Record<string, EmailDelivery> = {
  'email.delivered': 'delivered',
  'email.delivery_delayed': 'delayed',
  'email.complained': 'complained',
  'email.bounced': 'undelivered',
  // Resend did not try: the address is on its suppression list, or the send
  // failed on Resend's side (quota, domain). Either way it never arrived.
  'email.suppressed': 'failed',
  'email.failed': 'failed',
};

/** The statuses that mean the guest never got the email: the other channel may follow. */
export const isUndelivered = (status: EmailDelivery): boolean => status === 'undelivered' || status === 'failed';

const OUTCOMES: EmailDelivery[] = ['delivered', 'complained', 'undelivered', 'failed'];

/**
 * The statuses a report may not overwrite. Reports can come late, twice or
 * out of order: a delay never undoes an outcome, a delivery never undoes a
 * bounce or a complaint (a bounce can follow delivery, not the reverse), and
 * the first of bounce, failure and complaint stands. A report may always
 * repeat itself, so a retried one is recorded again.
 */
export const keptOver = (status: EmailDelivery): EmailDelivery[] =>
  status === 'delayed' ? OUTCOMES
    : OUTCOMES.filter(kept => kept !== 'delivered' && kept !== status);

const clip = (text: string): string => (text.length > 500 ? `${text.slice(0, 497)}...` : text);

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const errorFor = (type: string, data: Record<string, any>): string | null => {
  if (type === 'email.bounced') {
    const bounce = data.bounce ?? {};
    const kind = [text(bounce.type), text(bounce.subType)].filter(Boolean).join('/');
    const diagnostic = Array.isArray(bounce.diagnosticCode) ? text(bounce.diagnosticCode[0]) : '';
    const said = text(bounce.message) || diagnostic;
    return clip(`Bounce${kind ? ` ${kind}` : ''}${said ? `: ${said}` : ''}`);
  }
  if (type === 'email.suppressed') {
    const suppressed = data.suppressed ?? {};
    const kind = text(suppressed.type);
    const said = text(suppressed.message);
    return clip(`Suppressed${kind ? ` ${kind}` : ''}${said ? `: ${said}` : ''}`);
  }
  if (type === 'email.failed') {
    const reason = text(data.failed?.reason);
    return clip(`Failed${reason ? `: ${reason}` : ''}`);
  }
  if (type === 'email.complained') return 'Marked as spam';
  return null;
};

/** "Anna Berg <anna@example.com>" or "anna@example.com" -> the address. */
const addressOf = (value: unknown): string | null => {
  const raw = text(value);
  const bracketed = raw.match(/<([^<>]+)>\s*$/);
  return (bracketed ? bracketed[1].trim() : raw) || null;
};

/** A delivery report, or null for any event that is not one, or lacks an email id. */
export const readReport = (payload: any): DeliveryReport | null => {
  const type = text(payload?.type);
  const status = REPORTED[type];
  const data = payload?.data;
  const emailId = text(data?.email_id);
  if (!status || !data || typeof data !== 'object' || !emailId) return null;
  return {
    emailId,
    status,
    error: errorFor(type, data),
    address: Array.isArray(data.to) ? addressOf(data.to[0]) : addressOf(data.to),
  };
};

const encoder = new TextEncoder();

// No return annotation: a bare Uint8Array widens to ArrayBufferLike, which
// crypto.subtle.importKey refuses under TypeScript 5.7's DOM types.
const secretKey = (secret: string) => {
  const binary = atob(secret.trim().replace(/^whsec_/, ''));
  return Uint8Array.from(binary, character => character.charCodeAt(0));
};

/** Svix's signature: base64 HMAC-SHA256 of "<id>.<timestamp>.<body>". */
export const svixSignature = async (
  secret: string, id: string, timestamp: string, body: string,
): Promise<string> => {
  const key = await crypto.subtle.importKey('raw', secretKey(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(`${id}.${timestamp}.${body}`)));
  return btoa(String.fromCharCode(...mac));
};

const sameText = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
};

/** Svix's own libraries allow five minutes either way; so does this. */
const TOLERANCE_SECONDS = 5 * 60;

export const verifySignature = async (
  secret: string,
  headers: { id: string | null; timestamp: string | null; signature: string | null },
  body: string,
  now: number,
): Promise<boolean> => {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return false;
  const expected = await svixSignature(secret, id, timestamp, body);
  return signature.split(' ').some(entry => {
    const comma = entry.indexOf(',');
    return comma > 0 && entry.slice(0, comma) === 'v1' && sameText(entry.slice(comma + 1), expected);
  });
};

export type ResendStatusDeps = {
  /** The guest email Resend sent with this id, or null for any other email. */
  find: (emailId: string) => Promise<{ requestId: string | null } | null>;
  /** Records the report unless one of `kept` is already there. True when it was recorded. */
  record: (emailId: string, report: DeliveryReport, kept: EmailDelivery[]) => Promise<boolean>;
  /** Shows the owner that this request's email did not arrive. */
  noteBounce: (requestId: string) => Promise<void>;
  /** The guest asked for no more messages. */
  optOut: (requestId: string | null, address: string | null) => Promise<void>;
};

const reply = (status: number) => new Response(null, { status });

export const createResendStatusHandler = (
  config: { secret?: string | null; now?: () => number },
  deps: ResendStatusDeps,
) =>
  async (req: Request): Promise<Response> => {
    if (req.method !== 'POST') return reply(405);
    if (!config.secret) return reply(503);
    // The signature covers the raw body, byte for byte: read it before parsing.
    const body = await req.text();
    const signed = await verifySignature(config.secret, {
      id: req.headers.get('svix-id'),
      timestamp: req.headers.get('svix-timestamp'),
      signature: req.headers.get('svix-signature'),
    }, body, (config.now ?? Date.now)());
    if (!signed) return reply(403);
    let payload: any;
    try {
      payload = JSON.parse(body);
    } catch {
      return reply(400);
    }
    // Opens, clicks and the rest say nothing about delivery. A 2xx tells
    // Resend not to send them again.
    if (!REPORTED[text(payload?.type)]) return reply(200);
    const report = readReport(payload);
    if (!report) return reply(400);
    // Owner alerts and summaries go through Resend too; only guest messages
    // have an attempt row.
    const attempt = await deps.find(report.emailId);
    if (!attempt) return reply(200);
    const recorded = await deps.record(report.emailId, report, keptOver(report.status));
    if (recorded && isUndelivered(report.status) && attempt.requestId) await deps.noteBounce(attempt.requestId);
    if (report.status === 'complained') await deps.optOut(attempt.requestId, report.address);
    return reply(200);
  };
