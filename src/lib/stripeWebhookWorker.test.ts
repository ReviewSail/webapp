// @vitest-environment node
//
// Runs the real stripe-webhook entrypoint. Only its remote imports, the
// database and Stripe are stand-ins.
import { createHmac, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { expect, it } from 'vitest';

const source = readFileSync(new URL('../../supabase/functions/stripe-webhook/index.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const ENV: Record<string, string> = { SUPABASE_URL: 'https://db.invalid', SUPABASE_SERVICE_ROLE_KEY: 'service', STRIPE_SECRET_KEY: 'stripe', STRIPE_WEBHOOK_SECRET: 'whsec' };
const ACCOUNT = '00000000-0000-4000-8000-0000000000a1';
const PERIOD_END = 1_800_000_000;

/** What is saved when Stripe says the host's subscription changed to this. */
async function saved(subscription: Record<string, unknown>) {
  const applied: Record<string, unknown>[] = [];
  const current = { id: 'sub_1', customer: 'cus_1', livemode: false, status: 'active', metadata: { account_id: ACCOUNT },
    items: { data: [{ current_period_end: PERIOD_END }] }, cancel_at: null, cancel_at_period_end: false, ...subscription };
  const rows = (table: string) => {
    const query = {
      select: () => query, eq: () => query, order: () => query, maybeSingle: async () => ({ data: null, error: null }),
      limit: async () => ({ data: table === 'accounts' ? [{ id: ACCOUNT, stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1', billing_revision: 1 }] : [], error: null }),
    };
    return query;
  };
  let handler!: (request: Request) => Promise<Response>;
  runInNewContext(compiled, {
    exports: {}, Request, Response, TextEncoder, AbortSignal, Date, Uint8Array, crypto: webcrypto, console: { error() {} },
    fetch: async () => Response.json(current),
    Deno: { env: { get: (name: string) => ENV[name] } },
    require: (name: string) => name.endsWith('server.ts') ? { serve: (fn: typeof handler) => { handler = fn; } }
      : { createClient: () => ({ from: rows, rpc: async (_: string, args: Record<string, unknown>) => { applied.push(args); return { data: { outcome: 'applied' }, error: null }; } }) },
  });
  const body = JSON.stringify({ id: 'evt_1', type: 'customer.subscription.updated', livemode: false, data: { object: current } });
  const time = Math.floor(Date.now() / 1000);
  const signature = `t=${time},v1=${createHmac('sha256', 'whsec').update(`${time}.${body}`).digest('hex')}`;
  const response = await handler(new Request('https://f.invalid', { method: 'POST', headers: { 'stripe-signature': signature }, body }));
  expect(response.status).toBe(200);
  expect(applied).toHaveLength(1);
  return applied[0];
}

it.each([
  ['goes on', {}, false],
  ['was cancelled the older way', { cancel_at_period_end: true }, true],
  // Plans made since Stripe's September 2025 version get a date instead.
  ['was cancelled in the billing portal', { cancel_at: PERIOD_END }, true],
])('knows when a plan %s', async (_, subscription, cancelled) => {
  expect(await saved(subscription)).toMatchObject({ p_status: 'active', p_cancel_at_period_end: cancelled, p_period_end: new Date(PERIOD_END * 1000).toISOString() });
});
