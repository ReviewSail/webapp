// @vitest-environment node
import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createStatusHandler, twilioSignature } from '../../supabase/functions/twilio-status/handler';

const URL_ = 'https://example.supabase.co/functions/v1/twilio-status';
const TOKEN = 'test-auth-token';

const nodeSignature = (params: Record<string, string>) =>
  createHmac('sha1', TOKEN)
    .update(URL_ + Object.keys(params).sort().map(key => key + params[key]).join(''))
    .digest('base64');

const post = (params: Record<string, string>, signature = nodeSignature(params)) =>
  new Request(URL_, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Twilio-Signature': signature },
    body: new URLSearchParams(params).toString(),
  });

const setup = (authToken = TOKEN) => {
  const record = vi.fn(async () => {});
  const optOut = vi.fn(async () => {});
  return { record, optOut, handle: createStatusHandler({ authToken, url: URL_ }, { record, optOut }) };
};

describe('twilioSignature', () => {
  it('matches Twilio’s documented method', async () => {
    const params = { MessageSid: 'SM1', MessageStatus: 'delivered', To: '+46701234567' };
    expect(await twilioSignature(TOKEN, URL_, params)).toBe(nodeSignature(params));
  });
});

describe('twilio-status', () => {
  it('records a delivery report from Twilio', async () => {
    const { handle, record } = setup();
    const res = await handle(post({ MessageSid: 'SM1', MessageStatus: 'delivered', To: '+46701234567' }));
    expect(res.status).toBe(200);
    expect(record).toHaveBeenCalledWith('SM1', 'delivered', null);
  });

  it('records a failure with its error code, so email can follow', async () => {
    const { handle, record } = setup();
    await handle(post({ MessageSid: 'SM2', MessageStatus: 'undelivered', ErrorCode: '30005', To: '+46701234567' }));
    expect(record).toHaveBeenCalledWith('SM2', 'undelivered', '30005');
  });

  it('opts out a guest who blocked the sender', async () => {
    const { handle, optOut } = setup();
    await handle(post({ MessageSid: 'SM3', MessageStatus: 'failed', ErrorCode: '21610', To: '+46701234567' }));
    expect(optOut).toHaveBeenCalledWith('+46701234567');
  });

  it('refuses a request Twilio did not sign', async () => {
    const { handle, record } = setup();
    const res = await handle(post({ MessageSid: 'SM1', MessageStatus: 'delivered' }, 'forged'));
    expect(res.status).toBe(403);
    expect(record).not.toHaveBeenCalled();
  });

  it('refuses a signed request whose fields were changed', async () => {
    const { handle, record } = setup();
    const signature = nodeSignature({ MessageSid: 'SM1', MessageStatus: 'failed' });
    const res = await handle(post({ MessageSid: 'SM1', MessageStatus: 'delivered' }, signature));
    expect(res.status).toBe(403);
    expect(record).not.toHaveBeenCalled();
  });

  it('does nothing when Twilio is not set up', async () => {
    const { handle, record } = setup('');
    const res = await handle(post({ MessageSid: 'SM1', MessageStatus: 'delivered' }));
    expect(res.status).toBe(503);
    expect(record).not.toHaveBeenCalled();
  });

  it('accepts only POST with a message id and status', async () => {
    const { handle } = setup();
    expect((await handle(new Request(URL_))).status).toBe(405);
    expect((await handle(post({ MessageStatus: 'delivered' }))).status).toBe(400);
  });
});
