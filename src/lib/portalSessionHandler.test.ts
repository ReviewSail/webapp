// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPortalHandler, type PortalConfig } from '../../supabase/functions/create-portal-session/handler';

const deps = {
  getUserId: vi.fn(),
  callerRow: vi.fn(),
  account: vi.fn(),
  stripe: vi.fn(),
};
const config: PortalConfig = { appUrl: 'https://app.reviewsail.com', stripeConfigured: true };

const request = (body?: unknown, auth: string | null = 'Bearer user-token') => new Request('https://fn.invalid', {
  method: 'POST',
  headers: { Origin: 'https://app.reviewsail.com', ...(auth ? { Authorization: auth } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
  ...(body ? { body: JSON.stringify(body) } : {}),
});
const run = async (body?: unknown, cfg = config, auth?: string | null) => {
  const response = await createPortalHandler(cfg, deps)(request(body, auth === undefined ? 'Bearer user-token' : auth));
  return { status: response.status, body: await response.json() };
};

// Stripe's replies, keyed by path. A POST to the portal answers with a URL.
let stripe: Record<string, any>;
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  deps.getUserId.mockResolvedValue('owner');
  deps.callerRow.mockResolvedValue({ accountId: 'acct-1', role: 'admin' });
  deps.account.mockResolvedValue({ stripeCustomerId: 'cus_1', stripeSubscriptionId: 'sub_1' });
  stripe = {
    'customers/cus_1': { id: 'cus_1', invoice_settings: { default_payment_method: null }, default_source: null },
    'subscriptions/sub_1': { id: 'sub_1', customer: 'cus_1', default_payment_method: null, default_source: null },
    'billing_portal/sessions': { url: 'https://billing.stripe.com/p/session/test_1' },
  };
  deps.stripe.mockImplementation(async (path: string) => stripe[path] ?? null);
});

describe('the billing portal', () => {
  it('opens the portal, coming back to Billing, as before', async () => {
    expect(await run()).toEqual({ status: 200, body: { url: 'https://billing.stripe.com/p/session/test_1' } });
    expect(deps.stripe).toHaveBeenCalledOnce();
    const [path, params] = deps.stripe.mock.calls[0];
    expect(path).toBe('billing_portal/sessions');
    expect(Object.fromEntries(params)).toEqual({ customer: 'cus_1', return_url: 'https://app.reviewsail.com/settings?tab=billing' });
  });

  it('opens straight at the card form when asked to add a card', async () => {
    expect((await run({ flow: 'add_card' })).body).toEqual({ url: 'https://billing.stripe.com/p/session/test_1' });
    expect(Object.fromEntries(deps.stripe.mock.calls[0][1])).toEqual({
      customer: 'cus_1',
      return_url: 'https://app.reviewsail.com/settings?tab=billing',
      'flow_data[type]': 'payment_method_update',
      'flow_data[after_completion][type]': 'redirect',
      'flow_data[after_completion][redirect][return_url]': 'https://app.reviewsail.com/settings?tab=billing',
    });
  });

  it('falls back to the plain portal if Stripe turns the direct card link down', async () => {
    deps.stripe.mockImplementation(async (path: string, params?: URLSearchParams) =>
      params?.has('flow_data[type]') ? null : stripe[path]);
    expect(await run({ flow: 'add_card' })).toEqual({ status: 200, body: { url: 'https://billing.stripe.com/p/session/test_1' } });
    expect(deps.stripe).toHaveBeenCalledTimes(2);
    expect(deps.stripe.mock.calls[1][1].has('flow_data[type]')).toBe(false);
  });

  it('says so when Stripe has no portal for the account', async () => {
    stripe['billing_portal/sessions'] = null;
    expect(await run()).toEqual({ status: 502, body: { error: "Couldn't open the billing portal. Try again in a moment." } });
  });

  it('tells the app there is no customer yet', async () => {
    deps.account.mockResolvedValue({ stripeCustomerId: null, stripeSubscriptionId: null });
    expect(await run({ flow: 'add_card' })).toEqual({ status: 400, body: { error: 'no_customer' } });
    expect(deps.stripe).not.toHaveBeenCalled();
  });

  it('returns a mock URL when Stripe is not set up', async () => {
    expect((await run(undefined, { ...config, stripeConfigured: false })).body).toEqual({
      url: 'https://app.reviewsail.com/settings?tab=billing&portal_mock=true', isMock: true,
    });
  });
});

describe('who may use it', () => {
  it('needs a signed-in caller', async () => {
    expect((await run(undefined, config, null)).status).toBe(401);
    deps.getUserId.mockResolvedValue(null);
    expect((await run({ check: 'card' })).status).toBe(401);
    expect(deps.stripe).not.toHaveBeenCalled();
  });

  it('is for admins only, card check included', async () => {
    deps.callerRow.mockResolvedValue({ accountId: 'acct-1', role: 'staff' });
    expect(await run({ check: 'card' })).toEqual({ status: 403, body: { error: 'Only admins can manage billing.' } });
    expect(deps.stripe).not.toHaveBeenCalled();
  });

  it("reads the caller's own account with their own token", async () => {
    await run({ check: 'card' });
    expect(deps.callerRow).toHaveBeenCalledWith('Bearer user-token', 'owner');
    expect(deps.account).toHaveBeenCalledWith('Bearer user-token', 'acct-1');
  });
});

describe('is a card saved?', () => {
  it('no, on a free trial that started without one', async () => {
    expect(await run({ check: 'card' })).toEqual({ status: 200, body: { hasCard: false } });
    // Only reads: nothing is created in Stripe.
    expect(deps.stripe.mock.calls.every(([, params]) => params === undefined)).toBe(true);
  });

  it("yes, once the portal saved one as the customer's default", async () => {
    stripe['customers/cus_1'].invoice_settings.default_payment_method = 'pm_1';
    expect((await run({ check: 'card' })).body).toEqual({ hasCard: true });
    expect(deps.stripe).toHaveBeenCalledOnce();
  });

  it('yes, for an older saved card', async () => {
    stripe['customers/cus_1'].default_source = 'card_1';
    expect((await run({ check: 'card' })).body).toEqual({ hasCard: true });
  });

  it("yes, when the card is on the subscription instead", async () => {
    stripe['subscriptions/sub_1'].default_payment_method = 'pm_2';
    expect((await run({ check: 'card' })).body).toEqual({ hasCard: true });
  });

  it("doesn't count a card on a subscription that belongs to someone else", async () => {
    stripe['subscriptions/sub_1'] = { id: 'sub_1', customer: 'cus_other', default_payment_method: 'pm_2' };
    expect((await run({ check: 'card' })).body).toEqual({ hasCard: false });
  });

  it('no, without a Stripe customer or a deleted one', async () => {
    deps.account.mockResolvedValue({ stripeCustomerId: null, stripeSubscriptionId: null });
    expect((await run({ check: 'card' })).body).toEqual({ hasCard: false });
    deps.account.mockResolvedValue({ stripeCustomerId: 'cus_1', stripeSubscriptionId: null });
    stripe['customers/cus_1'] = { id: 'cus_1', deleted: true };
    expect((await run({ check: 'card' })).body).toEqual({ hasCard: false });
  });

  it("can't tell when Stripe doesn't answer, or isn't set up", async () => {
    stripe['customers/cus_1'] = null;
    expect(await run({ check: 'card' })).toEqual({ status: 502, body: { error: "Couldn't check for a saved card." } });
    expect((await run({ check: 'card' }, { ...config, stripeConfigured: false })).body).toEqual({ hasCard: null });
  });
});
