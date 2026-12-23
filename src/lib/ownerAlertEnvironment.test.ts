// @vitest-environment node
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { createOwnerAlertHandler } from '../../supabase/functions/owner-feedback-alerts/handler';
import { sendSendingHealthAlert } from '../../supabase/functions/owner-feedback-alerts/healthAlert';
import { sendOperatorNotice } from '../../supabase/functions/owner-feedback-alerts/operatorNotices';
import { sendTrialReminder } from '../../supabase/functions/owner-feedback-alerts/trialReminder';

// Execute the actual entrypoint; only its remote imports and external I/O are mocked.
const source = readFileSync(new URL('../../supabase/functions/owner-feedback-alerts/index.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const base = { CRON_SECRET: 'synthetic-cron', OWNER_ALERTS_ENABLED: 'true', APP_URL: 'https://example.invalid' };
const owner = { OWNER_ALERT_RESEND_API_KEY: 'synthetic-owner-key', OWNER_ALERT_RESEND_FROM_EMAIL: 'owner-alerts@example.invalid' };
const shared = { RESEND_API_KEY: 'synthetic-guest-key', RESEND_FROM_EMAIL: 'guest-requests@example.invalid' };

function start(env: Record<string, string | undefined>, healthClaim: unknown = null, notice: unknown = null, reminder: unknown = null) {
  let handler!: (request: Request) => Promise<Response>;
  let claimed = false;
  const send = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit): Promise<Response> => Response.json({ id: 'synthetic-receipt' }));
  const rpc = vi.fn(async (name, args) => {
    if (name === 'finish_owner_alert_v1' || name === 'finish_sending_health_alert_v1' || name === 'finish_operator_notice_v1' || name === 'finish_trial_reminder_v1') return { data: true, error: null };
    if (name === 'claim_sending_health_alert_v1') return { data: healthClaim, error: null };
    if (name === 'claim_operator_notice_v1') return { data: notice, error: null };
    if (name === 'claim_trial_reminder_v1') return { data: reminder, error: null };
    if (args.p_state !== 'ready' || claimed) return { data: null, error: null };
    claimed = true;
    return { data: { id: 'job', token: 'claim', email: 'owner@example.invalid', property: 'Synthetic House' }, error: null };
  });
  const get = vi.fn((name: string) => env[name]);
  runInNewContext(compiled, {
    exports: {}, Deno: { env: { get } },
    require: (name: string) => {
      if (name === 'https://deno.land/std@0.190.0/http/server.ts') return { serve: (fn: typeof handler) => { handler = fn; } };
      if (name === 'https://esm.sh/@supabase/supabase-js@2.45.0') return { createClient: () => ({ rpc }) };
      if (name === './healthAlert.ts') return { sendSendingHealthAlert: (config: Parameters<typeof sendSendingHealthAlert>[0], db: Parameters<typeof sendSendingHealthAlert>[1]) => sendSendingHealthAlert(config, db, send) };
      if (name === './operatorNotices.ts') return { sendOperatorNotice: (config: Parameters<typeof sendOperatorNotice>[0], db: Parameters<typeof sendOperatorNotice>[1]) => sendOperatorNotice(config, db, send) };
      if (name === './trialReminder.ts') return { sendTrialReminder: (config: Parameters<typeof sendTrialReminder>[0], db: Parameters<typeof sendTrialReminder>[1]) => sendTrialReminder(config, db, send) };
      if (name === './handler.ts') return { createOwnerAlertHandler: (...args: Parameters<typeof createOwnerAlertHandler>) => createOwnerAlertHandler(args[0], args[1], send, async () => {}) };
      throw new Error(`Unexpected import: ${name}`);
    },
  });
  return { rpc, send, get, invoke: (authorization = 'Bearer synthetic-cron') => handler(new Request('https://example.invalid', {
    method: 'POST', headers: { authorization },
  })) };
}

describe('owner-alert entrypoint credential isolation', () => {
  it.each([
    ['no credentials', {}],
    ['shared credentials only', shared],
    ['missing owner key with shared fallback available', { ...shared, OWNER_ALERT_RESEND_FROM_EMAIL: owner.OWNER_ALERT_RESEND_FROM_EMAIL }],
    ['missing owner sender with shared fallback available', { ...shared, OWNER_ALERT_RESEND_API_KEY: owner.OWNER_ALERT_RESEND_API_KEY }],
    ['empty owner key', { ...shared, ...owner, OWNER_ALERT_RESEND_API_KEY: '' }],
    ['empty owner sender', { ...shared, ...owner, OWNER_ALERT_RESEND_FROM_EMAIL: '' }],
  ])('fails closed: %s', async (_label, settings) => {
    const test = start({ ...base, ...settings });
    const response = await test.invoke();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ state: 'configuration_missing' });
    expect(test.rpc.mock.calls.filter(([name]) => name === 'claim_owner_alert_v1')).toEqual([
      ['claim_owner_alert_v1', { p_state: 'configuration_missing' }],
    ]);
    // The sending health check has no credentials of its own to fall back on.
    expect(test.rpc).not.toHaveBeenCalledWith('claim_sending_health_alert_v1', {});
    expect(test.rpc).not.toHaveBeenCalledWith('claim_operator_notice_v1', {});
    expect(test.rpc).not.toHaveBeenCalledWith('claim_trial_reminder_v1', {});
    expect(test.send).not.toHaveBeenCalled();
    expect(test.get.mock.calls.flat()).not.toContain('RESEND_API_KEY');
    expect(test.get.mock.calls.flat()).not.toContain('RESEND_FROM_EMAIL');
  });
  it.each([['owner only', owner], ['both credential sets', { ...shared, ...owner }]])('uses only owner credentials: %s', async (_label, settings) => {
    const test = start({ ...base, ...settings });
    expect(await (await test.invoke()).json()).toEqual({ state: 'ready', processed: 1 });
    expect(test.send).toHaveBeenCalledTimes(1);
    const init = test.send.mock.calls[0][1] as RequestInit & { headers: Record<string, string>; body: string };
    expect(init.headers.Authorization).toBe('Bearer synthetic-owner-key');
    expect(JSON.parse(init.body).from).toBe('owner-alerts@example.invalid');
  });
  it.each([undefined, 'false', 'TRUE'])('still requires explicit enablement: %s', async enabled => {
    const test = start({ ...base, ...owner, OWNER_ALERTS_ENABLED: enabled });
    expect(await (await test.invoke()).json()).toEqual({ state: 'disabled' });
    expect(test.send).not.toHaveBeenCalled();
  });
});

describe('sending health alert in the owner-alert entrypoint', () => {
  const stopped = { token: 'health', email: 'operator@example.invalid', kind: 'stopped', since: '2026-12-09T04:00:05Z' };

  it('emails the operator with the owner-alert credentials when sending has stopped', async () => {
    const test = start({ ...base, ...owner, ...shared }, stopped);
    expect((await test.invoke()).status).toBe(200);
    const health = test.send.mock.calls.map(call => call[1] as RequestInit & { headers: Record<string, string>; body: string })
      .find(init => JSON.parse(init.body).to[0] === 'operator@example.invalid')!;
    expect(health.headers.Authorization).toBe('Bearer synthetic-owner-key');
    expect(JSON.parse(health.body)).toMatchObject({ from: 'owner-alerts@example.invalid', subject: 'Guest messages have stopped sending' });
    expect(test.rpc).toHaveBeenCalledWith('finish_sending_health_alert_v1', { p_token: 'health', p_sent: true });
  });

  it('still checks while guest-note alerts are switched off', async () => {
    const test = start({ ...base, ...owner, OWNER_ALERTS_ENABLED: 'false' }, stopped);
    expect(await (await test.invoke()).json()).toEqual({ state: 'disabled' });
    expect(test.send).toHaveBeenCalledTimes(1);
  });

  it('never runs for a caller without the cron secret', async () => {
    const test = start({ ...base, ...owner }, stopped);
    expect((await test.invoke('Bearer wrong')).status).toBe(401);
    expect(test.rpc).not.toHaveBeenCalled();
    expect(test.send).not.toHaveBeenCalled();
  });
});

describe('notices to ReviewSail in the owner-alert entrypoint', () => {
  const notice = { token: 'notice', key: 'k', email: 'operator@example.invalid', kind: 'sender_name', hostEmail: 'host@example.invalid',
    property: 'Sea Inn', sender: 'Sea Inn', locationId: 'p', accountId: 'a' };

  it('are emailed with the owner-alert credentials, also when guest-note alerts are off', async () => {
    const test = start({ ...base, ...owner, ...shared, OWNER_ALERTS_ENABLED: 'false' }, null, notice);
    expect(await (await test.invoke()).json()).toEqual({ state: 'disabled' });
    const init = test.send.mock.calls[0][1] as RequestInit & { headers: Record<string, string>; body: string };
    expect(init.headers.Authorization).toBe('Bearer synthetic-owner-key');
    expect(JSON.parse(init.body)).toMatchObject({ to: ['operator@example.invalid'], subject: 'Sender name to approve: Sea Inn' });
    expect(test.rpc).toHaveBeenCalledWith('finish_operator_notice_v1', { p_token: 'notice', p_sent: true });
  });

  it('never go out for a caller without the cron secret', async () => {
    const test = start({ ...base, ...owner }, null, notice);
    expect((await test.invoke('Bearer wrong')).status).toBe(401);
    expect(test.rpc).not.toHaveBeenCalled();
  });
});

describe('trial reminders in the owner-alert entrypoint', () => {
  const reminder = { token: 'trial', key: 'k', email: 'host@example.invalid', endsOn: '2027-01-06', property: 'Sea Inn' };

  it('are emailed with the owner-alert credentials, also when guest-note alerts are off', async () => {
    const test = start({ ...base, ...owner, ...shared, OWNER_ALERTS_ENABLED: 'false' }, null, null, reminder);
    expect(await (await test.invoke()).json()).toEqual({ state: 'disabled' });
    const init = test.send.mock.calls[0][1] as RequestInit & { headers: Record<string, string>; body: string };
    expect(init.headers.Authorization).toBe('Bearer synthetic-owner-key');
    expect(JSON.parse(init.body)).toMatchObject({ to: ['host@example.invalid'], subject: 'Your free trial ends on Wednesday 6 January' });
    expect(init.body).toContain('https://example.invalid/settings?tab=billing');
    expect(test.rpc).toHaveBeenCalledWith('finish_trial_reminder_v1', { p_token: 'trial', p_sent: true });
  });

  it('never go out for a caller without the cron secret', async () => {
    const test = start({ ...base, ...owner }, null, null, reminder);
    expect((await test.invoke('Bearer wrong')).status).toBe(401);
    expect(test.rpc).not.toHaveBeenCalled();
  });
});
