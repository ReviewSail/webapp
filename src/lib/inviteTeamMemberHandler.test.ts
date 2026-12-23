// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInviteHandler, inviteEmailHtml, type InviteConfig } from '../../supabase/functions/invite-team-member/handler';

const deps = {
  getUserId: vi.fn(),
  callerRow: vi.fn(),
  account: vi.fn(),
  isMember: vi.fn(),
  takeAllowance: vi.fn(),
  revokePending: vi.fn(),
  insertInvitation: vi.fn(),
  revokeInvitation: vi.fn(),
  sendEmail: vi.fn(),
  token: vi.fn(),
};
const config: InviteConfig = { supabaseUrl: 'https://db.invalid', appUrl: 'https://app.reviewsail.com/', emailConfigured: true };

const post = (body: unknown, auth: string | null = 'Bearer user-token') => new Request('https://fn.invalid', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: 'https://evil.invalid', ...(auth ? { Authorization: auth } : {}) },
  body: JSON.stringify(body),
});
const run = async (body: unknown = { email: ' Cleaner@Example.com ', role: 'staff' }, cfg = config, auth?: string | null) => {
  const response = await createInviteHandler(cfg, deps)(post(body, auth === undefined ? 'Bearer user-token' : auth));
  return { status: response.status, body: await response.json() };
};

const invitation = { id: 'inv-1', email: 'cleaner@example.com', role: 'staff', expires_at: '2026-12-18T00:00:00Z', created_at: '2026-12-11T00:00:00Z', status: 'pending' };

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  deps.getUserId.mockResolvedValue('owner');
  deps.callerRow.mockResolvedValue({ accountId: 'acct-1', role: 'admin' });
  deps.account.mockResolvedValue({ name: 'Gransäng', subscriptionStatus: 'trialing' });
  deps.isMember.mockResolvedValue(false);
  deps.takeAllowance.mockResolvedValue({ allowed: true, limit: 10 });
  deps.revokePending.mockResolvedValue(undefined);
  deps.insertInvitation.mockResolvedValue(invitation);
  deps.sendEmail.mockResolvedValue(true);
  deps.token.mockReturnValue('tok_123');
});

describe('team invites', () => {
  it.each(['trialing', 'active'])('sends an invite while the account is %s', async (status) => {
    deps.account.mockResolvedValue({ name: 'Gransäng', subscriptionStatus: status });
    const result = await run();
    expect(result).toMatchObject({ status: 200, body: { success: true, emailed: true, invitation } });
    expect(deps.insertInvitation).toHaveBeenCalledWith({
      account_id: 'acct-1', email: 'cleaner@example.com', role: 'staff', token: 'tok_123', invited_by: 'owner',
    });
    // The link goes to the real app, never to whatever Origin the caller sent.
    const email = deps.sendEmail.mock.calls[0][0];
    expect(email.to).toBe('cleaner@example.com');
    expect(email.html).toContain('https://app.reviewsail.com/accept-invite?token=tok_123');
    expect(email.html).not.toContain('evil.invalid');
  });

  it('names the business in the invite once it has a name', async () => {
    await run();
    expect(deps.sendEmail.mock.calls[0][0].html).toContain('Join Gransäng on ReviewSail');
  });

  it('says "the team" while the account still has signup’s placeholder name', async () => {
    deps.account.mockResolvedValue({ name: 'My Account', subscriptionStatus: 'trialing' });
    await run();
    const { html } = deps.sendEmail.mock.calls[0][0];
    expect(html).toContain('Join the team on ReviewSail');
    expect(html).not.toContain('My Account');
  });

  it.each([
    ['inactive', 'Start your free trial in Billing'],
    [null, 'Start your free trial in Billing'],
    ['past_due', "Your last payment didn't go through"],
    ['canceled', 'Your plan has ended'],
  ])('refuses while the account is %s, before writing anything', async (status, words) => {
    deps.account.mockResolvedValue({ name: 'Gransäng', subscriptionStatus: status });
    const result = await run();
    expect(result.status).toBe(402);
    expect(result.body.code).toBe('plan_required');
    expect(result.body.error).toContain(words);
    expect(deps.revokePending).not.toHaveBeenCalled();
    expect(deps.insertInvitation).not.toHaveBeenCalled();
    expect(deps.sendEmail).not.toHaveBeenCalled();
  });

  it('wears ReviewSail’s blue in the email, not the old purple', () => {
    const html = inviteEmailHtml({ teamName: 'Harbour Inn', role: 'staff', email: 'a@example.com', link: 'https://app.example/invite' });
    expect(html).not.toContain('#4f46e5');
    expect(html.match(/background-color: #0071c2/g)).toHaveLength(2); // The header and the button.
    expect(html).toContain('color: #0071c2; word-break');
  });

  it('needs a signed-in admin', async () => {
    expect((await run(undefined, config, null)).status).toBe(401);
    deps.getUserId.mockResolvedValue(null);
    expect((await run()).status).toBe(401);
    deps.getUserId.mockResolvedValue('owner');
    deps.callerRow.mockResolvedValue({ accountId: 'acct-1', role: 'staff' });
    expect(await run()).toMatchObject({ status: 403, body: { error: 'Only admins can invite team members.' } });
    expect(deps.insertInvitation).not.toHaveBeenCalled();
  });

  it('checks the plan of the caller’s own account, not one named in the request', async () => {
    await run({ email: 'cleaner@example.com', role: 'staff', accountId: 'someone-elses' });
    expect(deps.account).toHaveBeenCalledWith('acct-1');
    expect(deps.insertInvitation.mock.calls[0][0].account_id).toBe('acct-1');
  });

  it('asks for a real email, and turns away people already on the team', async () => {
    expect(await run({ email: 'not an email' })).toMatchObject({ status: 400, body: { error: 'Enter a valid email address.' } });
    deps.isMember.mockResolvedValue(true);
    expect(await run()).toMatchObject({ status: 409, body: { error: 'That person is already on your team.' } });
    expect(deps.insertInvitation).not.toHaveBeenCalled();
  });

  it('replaces any live invite, so only the newest link works', async () => {
    await run();
    expect(deps.revokePending).toHaveBeenCalledWith('acct-1', 'cleaner@example.com');
    expect(deps.revokePending.mock.invocationCallOrder[0]).toBeLessThan(deps.insertInvitation.mock.invocationCallOrder[0]);
  });

  it('takes back the invite when the email cannot be sent', async () => {
    deps.sendEmail.mockResolvedValue(false);
    expect((await run()).status).toBe(502);
    expect(deps.revokeInvitation).toHaveBeenCalledWith('inv-1');
  });

  it('creates the invite without emailing when email is not set up', async () => {
    const result = await run(undefined, { ...config, emailConfigured: false });
    expect(result).toMatchObject({ status: 200, body: { emailed: false } });
    expect(deps.sendEmail).not.toHaveBeenCalled();
  });

  it('makes admins only when asked, and staff otherwise', async () => {
    await run({ email: 'cohost@example.com', role: 'admin' });
    await run({ email: 'cleaner@example.com', role: 'owner' });
    expect(deps.insertInvitation.mock.calls.map(([row]) => row.role)).toEqual(['admin', 'staff']);
  });
});

describe('the daily limit on invites', () => {
  it('counts each invite against the caller’s own account', async () => {
    await run();
    expect(deps.takeAllowance.mock.calls).toEqual([['acct-1']]);
  });

  it('refuses in plain words once the account has used it up, and sends nothing', async () => {
    deps.takeAllowance.mockResolvedValue({ allowed: false, limit: 10 });
    expect(await run()).toEqual({
      status: 429,
      body: { error: 'That’s 10 invites in 24 hours, the most we allow. Try again tomorrow.', code: 'daily_limit' },
    });
    expect(deps.insertInvitation).not.toHaveBeenCalled();
    expect(deps.sendEmail).not.toHaveBeenCalled();
    // The link they were sent before keeps working.
    expect(deps.revokePending).not.toHaveBeenCalled();
  });

  it('says invites are paused when ReviewSail itself is at its limit', async () => {
    deps.takeAllowance.mockResolvedValue({ allowed: false, limit: 10, everyone: true });
    expect(await run()).toEqual({
      status: 429,
      body: { error: 'ReviewSail can’t send more invites today. Try again tomorrow.', code: 'daily_limit' },
    });
    expect(deps.revokePending).not.toHaveBeenCalled();
  });

  it('isn’t used up by an invite that was never going to be sent', async () => {
    await run({ email: 'not an address' });
    deps.isMember.mockResolvedValue(true);
    await run();
    deps.account.mockResolvedValue({ name: 'Gransäng', subscriptionStatus: 'inactive' });
    await run();
    expect(deps.takeAllowance).not.toHaveBeenCalled();
  });

  it('sends nothing when the count can’t be read', async () => {
    deps.takeAllowance.mockRejectedValue(new Error('database unavailable'));
    expect((await run()).status).toBe(500);
    expect(deps.sendEmail).not.toHaveBeenCalled();
  });
});
