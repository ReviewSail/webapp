// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  composeSendingHealthAlert, sendSendingHealthAlert,
} from '../../supabase/functions/owner-feedback-alerts/healthAlert';

const config = { resendKey: 'test-key', from: 'alerts@example.invalid' };
const claim = { token: 'token-a', email: 'operator@example.invalid', kind: 'stopped', since: '2026-12-09T04:00:05Z' };
const rpc = vi.fn();
const send = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockImplementation(async (name: string) => ({
    data: name === 'claim_sending_health_alert_v1' ? claim : true, error: null,
  }));
  send.mockResolvedValue(new Response(JSON.stringify({ id: 'provider-1' }), { status: 200 }));
});

describe('sending health alert email', () => {
  it('says plainly that guest messages stopped, and since when in Stockholm time', () => {
    const email = composeSendingHealthAlert({ kind: 'stopped', since: '2026-12-09T04:00:05Z' });
    expect(email.subject).toBe('Guest messages have stopped sending');
    expect(email.text).toContain('last finished at 05:00 on 9 Dec (Stockholm time)');
    expect(email.text).toContain('No guest emails go out until it runs again.');
    expect(email.html).toContain('Guest messages have stopped sending');
  });

  it('says when sending is working again', () => {
    const email = composeSendingHealthAlert({ kind: 'recovered', since: '2026-12-09T06:00:04Z' });
    expect(email.subject).toBe('Guest messages are sending again');
    expect(email.text).toContain('finished normally at 07:00 on 9 Dec (Stockholm time)');
  });

  it('copes with a run that never finished', () => {
    expect(composeSendingHealthAlert({ kind: 'stopped', since: null }).text)
      .toContain('has not finished recently');
  });
});

describe('sending health alert worker', () => {
  it('does nothing when there is no change to report', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null });
    expect(await sendSendingHealthAlert(config, rpc, send)).toBe('nothing_to_send');
    expect(send).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('sends one email per incident and records it as sent', async () => {
    expect(await sendSendingHealthAlert(config, rpc, send)).toBe('sent');
    expect(send).toHaveBeenCalledTimes(1);
    const [, init] = send.mock.calls[0];
    expect(init.headers['Idempotency-Key']).toBe('sending-health/stopped/2026-12-09T04:00:05Z');
    expect(JSON.parse(init.body)).toMatchObject({
      from: 'alerts@example.invalid', to: ['operator@example.invalid'],
      subject: 'Guest messages have stopped sending',
    });
    expect(rpc).toHaveBeenLastCalledWith('finish_sending_health_alert_v1', { p_token: 'token-a', p_sent: true });
  });

  it('records a rejected email as not sent, so it is tried again later', async () => {
    send.mockResolvedValueOnce(new Response('{}', { status: 422 }));
    expect(await sendSendingHealthAlert(config, rpc, send)).toBe('not_sent');
    expect(rpc).toHaveBeenLastCalledWith('finish_sending_health_alert_v1', { p_token: 'token-a', p_sent: false });
  });

  it('records a timeout as not sent; the idempotency key stops a double email', async () => {
    send.mockRejectedValueOnce(new Error('timeout'));
    expect(await sendSendingHealthAlert(config, rpc, send)).toBe('not_sent');
    expect(rpc).toHaveBeenLastCalledWith('finish_sending_health_alert_v1', { p_token: 'token-a', p_sent: false });
  });

  it('never sends without the email settings', async () => {
    expect(await sendSendingHealthAlert({ resendKey: undefined, from: 'a@example.invalid' }, rpc, send)).toBe('not_configured');
    expect(await sendSendingHealthAlert({ resendKey: 'k', from: undefined }, rpc, send)).toBe('not_configured');
    expect(rpc).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('ignores an unreadable claim instead of emailing a bad address', async () => {
    rpc.mockResolvedValueOnce({ data: { token: 'x', email: '', kind: 'stopped' }, error: null });
    expect(await sendSendingHealthAlert(config, rpc, send)).toBe('invalid_claim');
    expect(send).not.toHaveBeenCalled();
  });

  it('reports a database error without sending', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    expect(await sendSendingHealthAlert(config, rpc, send)).toBe('claim_failed');
    expect(send).not.toHaveBeenCalled();
  });
});
