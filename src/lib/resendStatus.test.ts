// @vitest-environment node
import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  createResendStatusHandler, keptOver, readReport, svixSignature, verifySignature,
} from '../../supabase/functions/resend-status/handler';

const URL_ = 'https://example.supabase.co/functions/v1/resend-status';
// Svix's documented example secret.
const SECRET = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw';
const NOW = Date.parse('2026-12-09T23:41:12Z');
const STAMP = String(Math.floor(NOW / 1000));

const nodeSignature = (id: string, timestamp: string, body: string, secret = SECRET) =>
  createHmac('sha256', Buffer.from(secret.slice('whsec_'.length), 'base64'))
    .update(`${id}.${timestamp}.${body}`)
    .digest('base64');

const event = (type: string, data: Record<string, unknown> = {}) => ({
  type,
  created_at: '2026-12-09T23:41:12.126Z',
  data: {
    created_at: '2026-12-09T23:41:11.894Z',
    email_id: 'em_1',
    from: 'Gransäng <reviews@reviewsail.com>',
    to: ['guest@example.com'],
    subject: 'How was your stay?',
    ...data,
  },
});

const post = (payload: unknown, headers: Record<string, string> = {}) => {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return new Request(URL_, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'svix-id': 'msg_1',
      'svix-timestamp': STAMP,
      'svix-signature': `v1,${nodeSignature('msg_1', STAMP, body)}`,
      ...headers,
    },
    body,
  });
};

const setup = (attempt: { requestId: string | null } | null = { requestId: 'req_1' }, changed = true, secret: string | null = SECRET) => {
  const find = vi.fn(async () => attempt);
  const record = vi.fn(async () => changed);
  const noteBounce = vi.fn(async () => {});
  const optOut = vi.fn(async () => {});
  const handle = createResendStatusHandler({ secret, now: () => NOW }, { find, record, noteBounce, optOut });
  return { find, record, noteBounce, optOut, handle };
};

describe('the Svix signature Resend sends', () => {
  it('matches Svix’s documented method', async () => {
    const body = JSON.stringify(event('email.delivered'));
    expect(await svixSignature(SECRET, 'msg_1', STAMP, body)).toBe(nodeSignature('msg_1', STAMP, body));
  });

  it('accepts any v1 signature in the list, for a secret being rotated', async () => {
    const body = '{}';
    const header = `v1,${nodeSignature('msg_1', STAMP, body, 'whsec_b2xkc2VjcmV0b2xkc2VjcmV0')} v1,${nodeSignature('msg_1', STAMP, body)}`;
    expect(await verifySignature(SECRET, { id: 'msg_1', timestamp: STAMP, signature: header }, body, NOW)).toBe(true);
  });

  it('refuses a report more than five minutes old or ahead, so a captured one cannot be replayed', async () => {
    const body = '{}';
    for (const offset of [-301, 301]) {
      const stamp = String(Math.floor(NOW / 1000) + offset);
      const signature = `v1,${nodeSignature('msg_1', stamp, body)}`;
      expect(await verifySignature(SECRET, { id: 'msg_1', timestamp: stamp, signature }, body, NOW)).toBe(false);
    }
  });

  it('refuses a missing header or another scheme', async () => {
    const body = '{}';
    const sig = nodeSignature('msg_1', STAMP, body);
    expect(await verifySignature(SECRET, { id: null, timestamp: STAMP, signature: `v1,${sig}` }, body, NOW)).toBe(false);
    expect(await verifySignature(SECRET, { id: 'msg_1', timestamp: STAMP, signature: `v2,${sig}` }, body, NOW)).toBe(false);
  });
});

describe('reading a Resend report', () => {
  it('records a bounce as undelivered, with what the mail server said', () => {
    const report = readReport(event('email.bounced', {
      bounce: { type: 'Permanent', subType: 'General', message: 'Sender not approved by Booking.com' },
    }));
    expect(report).toEqual({
      emailId: 'em_1', status: 'undelivered', address: 'guest@example.com',
      error: 'Bounce Permanent/General: Sender not approved by Booking.com',
    });
  });

  it('falls back to the SMTP diagnostic when a bounce has no message', () => {
    const report = readReport(event('email.bounced', {
      bounce: { type: 'Transient', subType: 'MailboxFull', diagnosticCode: ['smtp; 552 5.2.2 mailbox full'] },
    }));
    expect(report?.error).toBe('Bounce Transient/MailboxFull: smtp; 552 5.2.2 mailbox full');
  });

  it('treats a suppressed address and a failed send as not delivered', () => {
    expect(readReport(event('email.suppressed', {
      suppressed: { type: 'OnAccountSuppressionList', message: 'On the suppression list' },
    }))).toMatchObject({ status: 'failed', error: 'Suppressed OnAccountSuppressionList: On the suppression list' });
    expect(readReport(event('email.failed', { failed: { reason: 'reached_daily_quota' } })))
      .toMatchObject({ status: 'failed', error: 'Failed: reached_daily_quota' });
  });

  it('records delivery, delay and a spam complaint', () => {
    expect(readReport(event('email.delivered'))).toMatchObject({ status: 'delivered', error: null });
    expect(readReport(event('email.delivery_delayed'))).toMatchObject({ status: 'delayed', error: null });
    expect(readReport(event('email.complained'))).toMatchObject({ status: 'complained', error: 'Marked as spam' });
  });

  it('reads an address written with a display name', () => {
    expect(readReport(event('email.complained', { to: ['Anna Berg <Anna@Example.com>'] }))?.address).toBe('Anna@Example.com');
  });

  it('keeps a long error to a readable length', () => {
    const report = readReport(event('email.bounced', { bounce: { type: 'Permanent', subType: 'General', message: 'x'.repeat(2000) } }));
    expect(report!.error!.length).toBeLessThanOrEqual(500);
  });

  it('ignores the events that say nothing about delivery', () => {
    for (const type of ['email.sent', 'email.opened', 'email.clicked', 'email.scheduled', 'email.received', 'domain.updated']) {
      expect(readReport(event(type))).toBeNull();
    }
  });
});

describe('which report stands', () => {
  it('never lets a delay or a late delivery undo a bounce', () => {
    expect(keptOver('delayed')).toEqual(expect.arrayContaining(['delivered', 'undelivered', 'failed', 'complained']));
    expect(keptOver('delivered')).toEqual(expect.arrayContaining(['undelivered', 'failed', 'complained']));
    expect(keptOver('delivered')).not.toContain('delayed');
  });

  it('lets a bounce after delivery stand, and lets the same report be recorded again', () => {
    expect(keptOver('undelivered')).not.toContain('delivered');
    expect(keptOver('undelivered')).not.toContain('undelivered');
    expect(keptOver('undelivered')).toEqual(expect.arrayContaining(['failed', 'complained']));
    expect(keptOver('failed')).not.toContain('failed');
  });
});

describe('resend-status', () => {
  it('records a bounce on the guest email it belongs to and shows it to the owner', async () => {
    const { handle, find, record, noteBounce, optOut } = setup();
    const res = await handle(post(event('email.bounced', { bounce: { type: 'Permanent', subType: 'General', message: 'No such user' } })));
    expect(res.status).toBe(200);
    expect(find).toHaveBeenCalledWith('em_1');
    expect(record).toHaveBeenCalledWith('em_1', expect.objectContaining({ status: 'undelivered' }), keptOver('undelivered'));
    expect(noteBounce).toHaveBeenCalledWith('req_1');
    expect(optOut).not.toHaveBeenCalled();
  });

  it('shows the owner a bounce only once, when a repeat report changes nothing', async () => {
    const { handle, noteBounce } = setup({ requestId: 'req_1' }, false);
    await handle(post(event('email.failed', { failed: { reason: 'x' } })));
    expect(noteBounce).not.toHaveBeenCalled();
  });

  it('records a delivery without telling the owner anything', async () => {
    const { handle, record, noteBounce } = setup();
    expect((await handle(post(event('email.delivered')))).status).toBe(200);
    expect(record).toHaveBeenCalledWith('em_1', expect.objectContaining({ status: 'delivered' }), keptOver('delivered'));
    expect(noteBounce).not.toHaveBeenCalled();
  });

  it('opts out a guest who marked the email as spam', async () => {
    const { handle, optOut, noteBounce } = setup();
    await handle(post(event('email.complained')));
    expect(optOut).toHaveBeenCalledWith('req_1', 'guest@example.com');
    expect(noteBounce).not.toHaveBeenCalled();
  });

  it('leaves other emails alone: owner alerts and summaries go through Resend too', async () => {
    const { handle, record, optOut } = setup(null);
    expect((await handle(post(event('email.complained')))).status).toBe(200);
    expect(record).not.toHaveBeenCalled();
    expect(optOut).not.toHaveBeenCalled();
  });

  it('acknowledges events it does not record, so Resend stops sending them', async () => {
    const { handle, find } = setup();
    expect((await handle(post(event('email.opened')))).status).toBe(200);
    expect(find).not.toHaveBeenCalled();
  });

  it('refuses a request Resend did not sign', async () => {
    const { handle, record } = setup();
    const res = await handle(post(event('email.bounced'), { 'svix-signature': 'v1,forged' }));
    expect(res.status).toBe(403);
    expect(record).not.toHaveBeenCalled();
  });

  it('refuses a signed report whose body was changed', async () => {
    const { handle, record } = setup();
    const signed = JSON.stringify(event('email.delivered'));
    const res = await handle(post(event('email.bounced'), { 'svix-signature': `v1,${nodeSignature('msg_1', STAMP, signed)}` }));
    expect(res.status).toBe(403);
    expect(record).not.toHaveBeenCalled();
  });

  it('does nothing when the webhook secret is not set', async () => {
    const { handle, record } = setup({ requestId: 'req_1' }, true, '');
    expect((await handle(post(event('email.bounced')))).status).toBe(503);
    expect(record).not.toHaveBeenCalled();
  });

  it('accepts only POST, and a delivery report needs an email id', async () => {
    const { handle } = setup();
    expect((await handle(new Request(URL_))).status).toBe(405);
    expect((await handle(post(event('email.bounced', { email_id: '' })))).status).toBe(400);
    expect((await handle(post('not json'))).status).toBe(400);
  });
});
