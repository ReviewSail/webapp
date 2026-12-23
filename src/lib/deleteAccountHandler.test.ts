// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  billingAtStripe, confirmationWord, createDeleteAccountHandler, scheduledEmail,
  type AccountRow, type DeleteAccountConfig, type DeleteAccountDeps, type DeletionRow,
} from '../../supabase/functions/delete-account/handler';

const config: DeleteAccountConfig = {
  cronSecret: 'cron-secret', appUrl: 'https://app.reviewsail.com', emailConfigured: true, supportEmail: 'hello@reviewsail.com',
};
const ended: AccountRow = { name: 'Gransäng Loft', subscriptionStatus: 'canceled', stripeCustomerId: 'cus_1', stripeSubscriptionId: 'sub_1' };
const NOW = new Date('2026-12-26T09:20:00Z');

let deps: { [K in keyof DeleteAccountDeps]: ReturnType<typeof vi.fn> };
let calls: string[];

beforeEach(() => {
  calls = [];
  deps = {
    getUser: vi.fn().mockResolvedValue({ id: 'user-1', email: 'owner@example.com' }),
    callerRow: vi.fn().mockResolvedValue({ accountId: 'acct-1', role: 'admin' }),
    account: vi.fn().mockResolvedValue(ended),
    checkPassword: vi.fn().mockResolvedValue('ok'),
    billing: vi.fn().mockResolvedValue('clear'),
    schedule: vi.fn().mockResolvedValue({ scheduledFor: '2026-12-26T09:00:00.000Z', already: false }),
    adminEmails: vi.fn().mockResolvedValue(['owner@example.com', 'partner@example.com']),
    sendEmail: vi.fn().mockResolvedValue(true),
    claim: vi.fn().mockResolvedValue([]),
    startPurge: vi.fn(),
    deletePhotos: vi.fn(),
    purgeData: vi.fn(),
    deleteSignIn: vi.fn(),
    update: vi.fn().mockResolvedValue(undefined),
    now: vi.fn(() => NOW),
  };
});

const handler = (cfg = config) => createDeleteAccountHandler(cfg, deps as unknown as DeleteAccountDeps);
const post = (body: unknown, auth: string | null = 'Bearer user-token') => new Request('https://fn.invalid', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: auth } : {}) },
  body: JSON.stringify(body),
});
const run = async (body: unknown = { confirm: 'Gransäng Loft', password: 'correct horse' }, auth?: string | null, cfg = config) => {
  const response = await handler(cfg)(post(body, auth === undefined ? 'Bearer user-token' : auth));
  return { status: response.status, body: await response.json() };
};

describe('scheduling a deletion', () => {
  it('needs a signed-in administrator', async () => {
    expect((await run(undefined, null)).status).toBe(401);
    deps.getUser.mockResolvedValue(null);
    expect((await run()).body.code).toBe('signed_out');
    deps.getUser.mockResolvedValue({ id: 'user-2', email: 'cleaner@example.com' });
    deps.callerRow.mockResolvedValue({ accountId: 'acct-1', role: 'staff' });
    expect(await run()).toMatchObject({ status: 403, body: { code: 'not_admin' } });
    expect(deps.schedule).not.toHaveBeenCalled();
  });

  it('wants the business name typed exactly, before it checks the password', async () => {
    expect(await run({ confirm: 'gransäng loft', password: 'x' })).toMatchObject({
      status: 400, body: { code: 'confirm_mismatch', error: 'Type Gransäng Loft to confirm.' },
    });
    expect(deps.checkPassword).not.toHaveBeenCalled();
    // The same letters, typed as a + combining ring on a phone, still match.
    expect((await run({ confirm: '  Gransäng   Loft ', password: 'x' })).status).toBe(200);
  });

  it('wants DELETE when nobody chose a business name', async () => {
    expect(confirmationWord('My Account')).toBe('DELETE');
    expect(confirmationWord(null)).toBe('DELETE');
    deps.account.mockResolvedValue({ ...ended, name: 'My Account' });
    expect((await run({ confirm: 'My Account', password: 'x' })).body.code).toBe('confirm_mismatch');
    expect((await run({ confirm: 'DELETE', password: 'x' })).status).toBe(200);
  });

  it('checks the password', async () => {
    expect((await run({ confirm: 'Gransäng Loft', password: '' })).body.code).toBe('password_required');
    deps.checkPassword.mockResolvedValue('wrong');
    expect(await run()).toMatchObject({ status: 403, body: { code: 'wrong_password' } });
    deps.checkPassword.mockResolvedValue('failed');
    expect(await run()).toMatchObject({ status: 503, body: { code: 'password_unchecked' } });
    expect(deps.checkPassword).toHaveBeenCalledWith('owner@example.com', 'correct horse', 'user-1');
    expect(deps.schedule).not.toHaveBeenCalled();
  });

  it('waits until billing is over, and never guesses', async () => {
    deps.billing.mockResolvedValue('live');
    expect(await run()).toMatchObject({ status: 409, body: { code: 'plan_active', error: 'Cancel your plan in Billing first.' } });
    deps.billing.mockResolvedValue('unknown');
    expect(await run()).toMatchObject({ status: 503, body: { code: 'billing_unchecked' } });
    expect(deps.schedule).not.toHaveBeenCalled();
    deps.billing.mockResolvedValue('clear');
    deps.schedule.mockRejectedValue(new Error('plan_active'));
    expect(await run()).toMatchObject({ status: 409, body: { code: 'plan_active' } });
  });

  it('schedules it and emails every administrator once', async () => {
    expect(await run()).toEqual({ status: 200, body: { success: true, scheduled_for: '2026-12-26T09:00:00.000Z', emailed: true } });
    expect(deps.schedule).toHaveBeenCalledWith('acct-1', 'user-1');
    expect(deps.sendEmail.mock.calls.map(([message]) => message.to)).toEqual(['owner@example.com', 'partner@example.com']);
    const [{ subject, html }] = deps.sendEmail.mock.calls[0];
    expect(subject).toBe('Your ReviewSail account will be deleted on 26 December 2026');
    expect(html).toContain('<strong>Gransäng Loft</strong>');
    expect(html).toContain('Keep my account');
    expect(html).toContain('https://app.reviewsail.com/settings?tab=account');

    deps.sendEmail.mockClear();
    deps.schedule.mockResolvedValue({ scheduledFor: '2026-12-26T09:00:00.000Z', already: true });
    expect((await run()).body).toMatchObject({ success: true, emailed: false });
    expect(deps.sendEmail).not.toHaveBeenCalled();
  });

  it('still schedules when email isn’t set up, and says so', async () => {
    expect((await run(undefined, undefined, { ...config, emailConfigured: false })).body).toMatchObject({ success: true, emailed: false });
    expect(deps.sendEmail).not.toHaveBeenCalled();
  });

  it('treats a wrong cron secret as an ordinary sign-in', async () => {
    deps.getUser.mockResolvedValue(null);
    expect((await run({ action: 'purge' }, 'Bearer guessed')).status).toBe(401);
    expect(deps.claim).not.toHaveBeenCalled();
  });
});

describe('billingAtStripe', () => {
  const stripe = (responses: Record<string, unknown>) => vi.fn(async (path: string) => {
    const key = Object.keys(responses).find(prefix => path.startsWith(prefix));
    return key ? responses[key] : null;
  });

  it('decides from the app alone when it can', async () => {
    const get = stripe({});
    expect(await billingAtStripe({ ...ended, subscriptionStatus: 'active' }, true, get)).toBe('live');
    expect(await billingAtStripe({ ...ended, subscriptionStatus: 'past_due' }, true, get)).toBe('live');
    expect(await billingAtStripe({ name: null, subscriptionStatus: 'inactive', stripeCustomerId: null, stripeSubscriptionId: null }, false, get)).toBe('clear');
    expect(get).not.toHaveBeenCalled();
  });

  it('asks Stripe, read-only, whenever there is billing history', async () => {
    const get = stripe({
      'subscriptions/sub_1': { status: 'canceled' },
      'subscriptions?customer=cus_1': { data: [{ status: 'canceled' }, { status: 'incomplete_expired' }], has_more: false },
    });
    expect(await billingAtStripe(ended, true, get)).toBe('clear');
    expect(get.mock.calls.map(([path]) => path)).toEqual([
      'subscriptions/sub_1', 'subscriptions?customer=cus_1&status=all&limit=100',
    ]);
  });

  it('lets a free trial without a card go: nothing bills', async () => {
    const trial = { name: null, subscriptionStatus: 'trialing', stripeCustomerId: null, stripeSubscriptionId: null };
    expect(await billingAtStripe(trial, false, stripe({}))).toBe('clear');
    expect(await billingAtStripe({ ...trial, stripeCustomerId: 'cus_1', stripeSubscriptionId: 'sub_1' }, true, stripe({}))).toBe('live');
    // A card added a moment ago shows at Stripe before it does here.
    expect(await billingAtStripe({ ...trial, stripeCustomerId: 'cus_1' }, true, stripe({
      'subscriptions?customer=cus_1': { data: [{ status: 'trialing' }], has_more: false },
    }))).toBe('live');
  });

  it('finds another live subscription on the same customer', async () => {
    const get = stripe({
      'subscriptions/sub_1': { status: 'canceled' },
      'subscriptions?customer=cus_1': { data: [{ status: 'canceled' }, { status: 'active' }], has_more: false },
    });
    expect(await billingAtStripe(ended, true, get)).toBe('live');
  });

  it('says unknown rather than guess', async () => {
    expect(await billingAtStripe(ended, false, stripe({}))).toBe('unknown');
    expect(await billingAtStripe(ended, true, stripe({}))).toBe('unknown');
    expect(await billingAtStripe(ended, true, stripe({
      'subscriptions/sub_1': { status: 'canceled' }, 'subscriptions?customer=cus_1': { data: [], has_more: true },
    }))).toBe('unknown');
    expect(await billingAtStripe(ended, true, vi.fn().mockRejectedValue(new Error('timeout')))).toBe('unknown');
  });
});

describe('the hourly purge', () => {
  /** One deletion row that update() really changes, so runs build on each other. */
  const store = (initial: Partial<DeletionRow> = {}) => {
    const row: DeletionRow = {
      id: 'del-1', account_id: 'acct-1', state: 'scheduled', scheduled_for: '2026-12-26T09:00:00Z', attempts: 0,
      member_ids: null, notify_emails: null, account_name: null,
      storage_deleted_at: null, data_deleted_at: null, sign_ins_deleted_at: null, ...initial,
    };
    deps.claim.mockImplementation(async () => (row.state === 'done' ? [] : [{ ...row }]));
    deps.startPurge.mockImplementation(async (_id: string, billing: string) => {
      calls.push(`start:${billing}`);
      if (billing !== 'clear') Object.assign(row, { state: 'held' });
      else if (row.state !== 'purging') Object.assign(row, {
        state: 'purging', member_ids: ['user-1', 'user-2', 'user-3'],
        notify_emails: ['owner@example.com'], account_name: 'Gransäng Loft',
      });
      return { ...row };
    });
    deps.update.mockImplementation(async (_id: string, patch: Record<string, unknown>) => {
      calls.push(`update:${Object.keys(patch).join(',')}`);
      Object.assign(row, patch);
    });
    deps.deletePhotos.mockImplementation(async () => { calls.push('photos'); });
    deps.purgeData.mockImplementation(async () => { calls.push('data'); row.data_deleted_at = NOW.toISOString(); });
    deps.deleteSignIn.mockImplementation(async (id: string) => { calls.push(`sign-in:${id}`); return 'deleted'; });
    return row;
  };
  const cron = async () => {
    const response = await handler()(post({ action: 'purge' }, 'Bearer cron-secret'));
    return { status: response.status, body: await response.json() };
  };

  it('does nothing when nothing is due', async () => {
    expect(await cron()).toEqual({ status: 200, body: { success: true, claimed: 0, finished: 0, held: 0, failed: 0 } });
    expect(deps.getUser).not.toHaveBeenCalled();
  });

  it('purges in order: billing, photos, data, sign-ins, then forgets who was there', async () => {
    const row = store();
    expect(await cron()).toMatchObject({ status: 200, body: { finished: 1, failed: 0 } });
    expect(calls).toEqual([
      'start:clear', 'photos', 'update:storage_deleted_at', 'data',
      'sign-in:user-1', 'sign-in:user-2', 'sign-in:user-3', 'update:sign_ins_deleted_at',
      'update:state,completed_at,member_ids,notify_emails,account_name,requested_by,last_error,lease_until',
    ]);
    expect(deps.sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'owner@example.com', subject: 'Your ReviewSail account has been deleted',
    }));
    expect(row).toMatchObject({ state: 'done', member_ids: null, notify_emails: null, account_name: null });
    // Done is done: the next run finds nothing.
    calls = [];
    expect((await cron()).body.claimed).toBe(0);
  });

  it('holds instead of deleting while a plan bills', async () => {
    const row = store();
    deps.billing.mockResolvedValue('live');
    expect(await cron()).toMatchObject({ status: 200, body: { held: 1, finished: 0 } });
    expect(calls).toEqual(['start:live']);
    expect(row.state).toBe('held');
    expect(deps.purgeData).not.toHaveBeenCalled();
  });

  it('records a failed start and deletes nothing', async () => {
    const row = store();
    deps.account.mockRejectedValue(new Error('account read failed'));
    expect(await cron()).toMatchObject({ status: 503, body: { failed: 1 } });
    expect(deps.startPurge).not.toHaveBeenCalled();
    expect(row).toMatchObject({ state: 'scheduled', attempts: 1, last_error: 'start_failed', lease_until: null });
  });

  it('resumes a purge that failed halfway, without repeating finished steps', async () => {
    const row = store();
    deps.deleteSignIn
      .mockImplementationOnce(async (id: string) => { calls.push(`sign-in:${id}`); return 'deleted'; })
      .mockImplementationOnce(async () => { throw new Error('auth down'); });

    expect(await cron()).toMatchObject({ status: 503, body: { failed: 1, finished: 0 } });
    expect(row).toMatchObject({ state: 'purging', attempts: 1, last_error: 'sign_ins_failed', sign_ins_deleted_at: null });
    expect(row.data_deleted_at).not.toBeNull();
    expect(deps.sendEmail).not.toHaveBeenCalled();

    // The next hour: photos and data are done, so only the sign-ins are left.
    calls = [];
    deps.deleteSignIn.mockImplementation(async (id: string) => { calls.push(`sign-in:${id}`); return id === 'user-1' ? 'missing' : 'deleted'; });
    expect(await cron()).toMatchObject({ status: 200, body: { finished: 1, failed: 0 } });
    expect(calls).toEqual([
      'sign-in:user-1', 'sign-in:user-2', 'sign-in:user-3', 'update:sign_ins_deleted_at',
      'update:state,completed_at,member_ids,notify_emails,account_name,requested_by,last_error,lease_until',
    ]);
    expect(deps.startPurge).toHaveBeenCalledTimes(1);
    expect(deps.purgeData).toHaveBeenCalledTimes(1);
    expect(row).toMatchObject({ state: 'done', last_error: null, member_ids: null });
  });

  it('resumes after the data step itself failed', async () => {
    const row = store();
    deps.purgeData.mockRejectedValueOnce(new Error('deadlock'));
    expect((await cron()).body.failed).toBe(1);
    expect(row).toMatchObject({ state: 'purging', last_error: 'data_failed', data_deleted_at: null });
    expect(row.storage_deleted_at).not.toBeNull();
    calls = [];
    expect((await cron()).body.finished).toBe(1);
    expect(calls[0]).toBe('data');
    expect(deps.deletePhotos).toHaveBeenCalledTimes(1);
  });

  it('treats an account that is already gone as billing-free', async () => {
    store();
    deps.account.mockResolvedValue(null);
    await cron();
    expect(deps.billing).not.toHaveBeenCalled();
    expect(calls[0]).toBe('start:clear');
  });
});

describe('the email that says when an account will be deleted', () => {
  it('has a ReviewSail blue button, not the old purple', () => {
    const { html } = scheduledEmail({ name: 'Harbour Inn', scheduledFor: '2027-01-06T10:00:00Z', appUrl: 'https://app.example', supportEmail: 'help@example.com' });
    expect(html).toMatch(/<a href="[^"]*" style="[^"]*background-color: #0071c2/);
    expect(html).not.toContain('#4f46e5');
  });
});
