// @vitest-environment node
//
// Runs the real create-checkout-session entrypoint. Only its remote imports,
// the database and Stripe are stand-ins.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../../supabase/functions/create-checkout-session/index.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const ENV: Record<string, string> = {
  SUPABASE_URL: 'https://db.invalid', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon',
  APP_URL: 'https://app.invalid', STRIPE_SECRET_KEY: 'stripe',
};
const NEW_URL = 'https://checkout.stripe.com/c/pay/cs_new';
type Stripe = Record<string, any>;

/** One press of the plan button, for an account whose last checkout was `cs_old`. */
async function press({ session = {}, subscription = 'canceled', others = [], blocked = false, first, sessions = [], refuse, recycles = true }: {
  session?: Stripe; subscription?: string; others?: Stripe[]; blocked?: boolean;
  /** Every checkout Stripe has for the customer. */
  sessions?: Stripe[];
  /** Stripe's error when it turns the new checkout down. */
  refuse?: Stripe;
  /** Whether the database agrees to start an unanswered attempt over. */
  recycles?: boolean;
  /** An account with nothing at Stripe yet, and what the database says about its free trial. */
  first?: { trial_used?: boolean; trial_days?: number; created_at?: string; customer_id?: string };
} = {}) {
  let attempt: Stripe = first ? { operation_id: 'op-1', created_at: new Date().toISOString(), customer_id: null, session_id: null, subscription_id: null, snapshot: { name: 'Host', email: 'host@example.invalid', app_url: 'https://app.invalid' }, ...first } : { operation_id: 'op-1', created_at: '2026-10-01T10:00:00Z', customer_id: 'cus_1', session_id: 'cs_old' as string | null, subscription_id: 'sub_old', snapshot: { name: 'Host', email: 'host@example.invalid', app_url: 'https://app.invalid' } };
  const replaced: string[] = [], recorded: (string | null)[] = [], logged: string[] = [];
  const rpc = async (name: string, args: any) => {
    if (name === 'record_billing_checkout') { recorded.push(args.p_session_id); return { data: true, error: null }; }
    if (blocked) return { data: { blocked: true }, error: null };
    // As the database does it: only the attempt named is replaced.
    if (recycles && args.p_expired_operation === attempt.operation_id) {
      replaced.push(attempt.operation_id);
      attempt = { ...attempt, operation_id: 'op-2', created_at: new Date().toISOString(), session_id: null };
    }
    return { data: { ...attempt }, error: null };
  };
  const old = { id: 'sub_old', customer: 'cus_1', status: subscription };
  const stripe: Stripe = {
    'checkout/sessions/cs_old': { id: 'cs_old', mode: 'subscription', status: 'complete', client_reference_id: 'acct-1', customer: 'cus_1', subscription: 'sub_old', ...session },
    'subscriptions/sub_old': old,
  };
  const created: { body: Record<string, string>; key: string }[] = [];
  const fetch = async (url: string, init: any) => {
    const path = url.replace('https://api.stripe.com/v1/', '');
    if (init.method === 'POST' && path === 'checkout/sessions') {
      created.push({ body: Object.fromEntries(new URLSearchParams(init.body)), key: init.headers['Idempotency-Key'] });
      if (refuse) return Response.json({ error: refuse }, { status: 400 });
      return Response.json({ id: 'cs_new', mode: 'subscription', status: 'open', client_reference_id: 'acct-1', customer: 'cus_1', url: NEW_URL });
    }
    if (init.method === 'POST' && path === 'customers') return Response.json({ id: 'cus_1' });
    if (path.startsWith('subscriptions?')) return Response.json({ data: [...(first ? [] : [old]), ...others], has_more: false });
    if (path.startsWith('checkout/sessions?')) return Response.json({ data: sessions, has_more: false });
    return stripe[path] ? Response.json(stripe[path]) : new Response('{}', { status: 404 });
  };
  const member = { select: () => member, eq: () => member, single: async () => ({ data: { account_id: 'acct-1', role: 'admin' }, error: null }) } as any;
  let handler!: (request: Request) => Promise<Response>;
  runInNewContext(compiled, {
    exports: {}, fetch, Request, Response, URLSearchParams, URL, AbortSignal, Date, console: { error: (...words: unknown[]) => { logged.push(words.join(' ')); } },
    Deno: { env: { get: (name: string) => ENV[name] } },
    require: (name: string) => name.endsWith('server.ts') ? { serve: (fn: typeof handler) => { handler = fn; } }
      : { createClient: () => ({ rpc, from: () => member, auth: { getUser: async () => ({ data: { user: { id: 'owner', email: 'host@example.invalid' } }, error: null }) } }) },
  });
  const response = await handler(new Request('https://f.invalid', { method: 'POST', headers: { Authorization: 'Bearer owner' } }));
  return { status: response.status, body: await response.json(), created, replaced, recorded, logged };
}

describe('starting a plan again', () => {
  it.each(['canceled', 'incomplete_expired'])('opens a new checkout once the plan the last one bought has ended (%s)', async subscription => {
    const { status, body, created, replaced } = await press({ subscription });
    expect({ status, body }).toEqual({ status: 200, body: { url: NEW_URL } });
    expect(replaced).toEqual(['op-1']);
    expect(created).toHaveLength(1);
    expect(created[0].key).toBe('reviewsail-checkout-v2-op-2');
    // One free trial per customer: this one pays from the first day.
    expect(created[0].body).not.toHaveProperty('subscription_data[trial_period_days]');
  });
  it.each(['active', 'trialing', 'past_due', 'unpaid', 'incomplete'])('never sells a second plan while the first is %s', async subscription => {
    const { status, created, replaced } = await press({ subscription });
    expect(status).toBe(409);
    expect(replaced).toEqual([]);
    expect(created).toEqual([]);
  });
  it('waits when Stripe hasn’t named the plan the checkout bought', async () => {
    const { status, body, created } = await press({ session: { subscription: null } });
    expect({ status, body }).toEqual({ status: 409, body: { error: 'Checkout already completed. Billing is updating; do not purchase again.' } });
    expect(created).toEqual([]);
  });
  it('doesn’t sell a plan to a customer with another one running', async () => {
    const { status, created } = await press({ others: [{ id: 'sub_2', customer: 'cus_1', status: 'active' }] });
    expect(status).toBe(409);
    expect(created).toEqual([]);
  });
  it('stops when the old plan belongs to someone else', async () => {
    const { status, created, replaced } = await press({ session: { subscription: 'sub_other' } });
    expect(status).toBe(503);
    expect(replaced).toEqual([]);
    expect(created).toEqual([]);
  });
  it('still opens a new checkout when the last one expired', async () => {
    const { status, created } = await press({ session: { status: 'expired', subscription: null } });
    expect(status).toBe(200);
    expect(created).toHaveLength(1);
  });
});

describe('adding a card to the free trial that setup started', () => {
  const trialDays = 'subscription_data[trial_period_days]';
  it('carries on the days that are left, and asks for the card', async () => {
    const { status, body, created } = await press({ first: { trial_used: true, trial_days: 9 } });
    expect({ status, body }).toEqual({ status: 200, body: { url: NEW_URL } });
    expect(created[0].body[trialDays]).toBe('9');
    // Without this Stripe only asks when something is due today.
    expect(created[0].body.payment_method_collection).toBe('always');
  });
  it('charges from the first day once the trial has ended', async () => {
    const { created } = await press({ first: { trial_used: true, trial_days: 0 } });
    expect(created).toHaveLength(1);
    expect(created[0].body).not.toHaveProperty([trialDays]);
  });
  it('gives no days back to a host who cancelled at Stripe during the trial', async () => {
    const { created } = await press({ first: { trial_used: true, trial_days: 9 }, others: [{ id: 'sub_1', customer: 'cus_1', status: 'canceled' }] });
    expect(created).toHaveLength(1);
    expect(created[0].body).not.toHaveProperty([trialDays]);
  });
  it('still gives the whole trial to an account that never had one', async () => {
    const { created } = await press({ first: { trial_used: false, trial_days: 0 } });
    expect(created[0].body[trialDays]).toBe('14');
    expect(created[0].body.payment_method_collection).toBe('if_required');
  });
});

describe('what Stripe is asked for', () => {
  const trial = { trial_used: true, trial_days: 9 };
  it('takes cards only, in the way Stripe accepts since September 2026', async () => {
    const { created } = await press({ first: trial });
    expect(created[0].body['allowed_payment_method_types[0]']).toBe('card');
    expect(Object.keys(created[0].body).filter(name => name.startsWith('payment_method_types'))).toEqual([]);
  });
  it('brings a host who turns back to Billing', async () => {
    const { created } = await press({ first: trial });
    expect(created[0].body.cancel_url).toBe('https://app.invalid/settings?tab=billing');
  });
  it('logs why Stripe said no, without anything about the host', async () => {
    const { status, logged } = await press({ first: trial, refuse: { type: 'invalid_request_error', code: 'parameter_unknown', param: 'mode', message: 'No such host@example.invalid' } });
    expect(status).toBe(503);
    expect(logged.join()).toContain('400 invalid_request_error parameter_unknown mode');
    expect(logged.join()).not.toContain('host@example.invalid');
  });
});

describe('a checkout that never got an answer', () => {
  const yesterday = new Date(Date.now() - 21 * 3_600_000).toISOString();
  const stale = { trial_used: true, trial_days: 3, created_at: yesterday, customer_id: 'cus_1' };
  const left = { id: 'cs_left', mode: 'subscription', status: 'open', client_reference_id: 'acct-1', customer: 'cus_1', url: 'https://checkout.stripe.com/c/pay/cs_left' };
  it('starts over once Stripe says it opened none', async () => {
    const { status, body, created, replaced } = await press({ first: stale });
    expect({ status, body }).toEqual({ status: 200, body: { url: NEW_URL } });
    expect(replaced).toEqual(['op-1']);
    expect(created.map(({ key }) => key)).toEqual(['reviewsail-checkout-v2-op-2']);
  });
  it('goes on with the one Stripe did open', async () => {
    const { status, body, created, replaced, recorded } = await press({ first: stale, sessions: [left] });
    expect({ status, body }).toEqual({ status: 200, body: { url: left.url } });
    expect(recorded).toEqual(['cs_left']);
    expect([...created, ...replaced]).toEqual([]);
  });
  it('sells nothing more when it was paid after all', async () => {
    const { status, created } = await press({ first: stale, sessions: [{ ...left, status: 'complete' }], others: [{ id: 'sub_1', customer: 'cus_1', status: 'trialing' }] });
    expect(status).toBe(409);
    expect(created).toEqual([]);
  });
  it('waits when the database won’t start it over', async () => {
    const { status, created } = await press({ first: stale, recycles: false });
    expect(status).toBe(409);
    expect(created).toEqual([]);
  });
});
