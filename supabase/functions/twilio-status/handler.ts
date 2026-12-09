/**
 * Twilio's delivery reports for guest texts. A text Twilio accepted can still
 * fail at the phone company; recording that lets the next hourly run send the
 * same message by email instead.
 */

export type StatusDeps = {
  record: (messageSid: string, status: string, errorCode: string | null) => Promise<void>;
  optOut: (phone: string) => Promise<void>;
};

const encoder = new TextEncoder();

/** Twilio's request signature: HMAC-SHA1 over the URL and the sorted form fields. */
export const twilioSignature = async (
  authToken: string, url: string, params: Record<string, string>,
): Promise<string> => {
  const key = await crypto.subtle.importKey('raw', encoder.encode(authToken),
    { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const data = url + Object.keys(params).sort().map(name => name + params[name]).join('');
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(data)));
  return btoa(String.fromCharCode(...mac));
};

const sameText = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
};

const reply = (status: number) => new Response(null, { status });

export const createStatusHandler = (config: { authToken?: string | null; url: string }, deps: StatusDeps) =>
  async (req: Request): Promise<Response> => {
    if (req.method !== 'POST') return reply(405);
    if (!config.authToken) return reply(503);
    const params = Object.fromEntries(new URLSearchParams(await req.text()));
    const expected = await twilioSignature(config.authToken, config.url, params);
    if (!sameText(req.headers.get('X-Twilio-Signature') || '', expected)) return reply(403);
    const sid = params.MessageSid?.trim();
    const status = params.MessageStatus?.trim();
    if (!sid || !status) return reply(400);
    const errorCode = params.ErrorCode?.trim() || null;
    await deps.record(sid, status, errorCode);
    // 21610: the guest has blocked this sender; never message them again.
    if (errorCode === '21610' && params.To) await deps.optOut(params.To);
    return reply(200);
  };
