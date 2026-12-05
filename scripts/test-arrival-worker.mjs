// Execute the actual worker with synthetic database/provider adapters only.
// The VM has no environment access, HTTP listener or real network fetch.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import vm from 'node:vm';
import ts from 'typescript';

const original = readFileSync(new URL('../supabase/functions/process-reviews/index.ts', import.meta.url), 'utf8');
assert.equal(original.match(/^import /gm)?.length, 2);
const source = original.replace(/^import .*$/gm, '');
const code = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  reportDiagnostics: true,
});
assert.equal(code.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
const orderId = '11111111-1111-4111-8111-111111111111';
const requestId = '22222222-2222-4222-8222-222222222222';

async function scenario({ phase = 'arrival', sms = false, phoneOptOut = false, denied = false,
  malformedCandidates = false, legacy = false } = {}) {
  const sends = [], claims = [], completions = [], selections = [];
  let handler;
  const env = {
    SUPABASE_URL: 'https://synthetic.example.invalid', SUPABASE_SERVICE_ROLE_KEY: 'synthetic-only',
    CRON_SECRET: 'synthetic-cron', APP_URL: 'https://app.example.invalid',
    RESEND_API_KEY: 'synthetic-resend', RESEND_FROM_EMAIL: 'hello@example.invalid',
    ...(sms ? { TWILIO_ACCOUNT_SID: 'synthetic-twilio', TWILIO_AUTH_TOKEN: 'synthetic-only', TWILIO_FROM_NUMBER: '+15550100000' } : {}),
  };
  const order = {
    id: orderId, source: 'direct', checkin_date: '2026-11-29T00:00:00Z', checkout_date: '2026-12-03T00:00:00Z',
    customers: { first_name: 'Synthetic', email: 'guest@example.invalid', phone: '+15550100001' },
    locations: { id: 'synthetic-property', account_id: 'synthetic-account', name: 'Synthetic House',
      checkin_schedule: legacy ? null : 'both', midstay_enabled: true, enable_email: true, enable_sms: true },
    review_requests: [{ id: requestId }],
  };
  const client = {
    from(table) {
      const data = table === 'opt_outs' ? (phoneOptOut ? [{ phone: '+15550100001' }] : [])
        : table === 'orders' ? [order] : [];
      const result = { data, error: null };
      const query = { then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); } };
      for (const method of ['select', 'eq', 'in', 'not', 'order', 'limit', 'lt', 'is', 'update']) {
        query[method] = () => query;
      }
      return query;
    },
    async rpc(name, args) {
      if (name === 'select_due_guest_messages') {
        selections.push(args);
        return { data: args.p_phase !== phase ? [] : malformedCandidates ? [{ order_id: orderId }]
          : [{ order_id: orderId, request_id: requestId }], error: null };
      }
      if (name === 'claim_message_send') {
        claims.push(args);
        return { data: { claimed: !denied, reason: denied ? 'previous_attempt_requires_review' : undefined }, error: null };
      }
      if (name === 'finish_message_send') {
        completions.push(args);
        return { data: true, error: null };
      }
      throw new Error('Unexpected synthetic RPC: ' + name);
    },
  };
  vm.runInNewContext(code.outputText, {
    serve(callback) { handler = callback; }, createClient: () => client,
    Deno: { env: { get: name => env[name] } },
    console: { log() {}, warn() {}, error() {} },
    Request, Response, URLSearchParams, AbortSignal, crypto: webcrypto, btoa,
    fetch: async (url, options) => {
      sends.push({ url, options });
      return new Response(JSON.stringify(url.includes('twilio') ? { sid: 'synthetic-sms' } : { id: 'synthetic-email' }), { status: 200 });
    },
  });
  assert.equal(typeof handler, 'function');
  const response = await handler(new Request('https://worker.example.invalid', {
    method: 'POST', headers: { authorization: 'Bearer synthetic-cron', 'Content-Type': 'application/json' }, body: '{}',
  }));
  const result = await response.json();
  assert.ok(selections.every(s => s.p_limit === 50));
  if (malformedCandidates) {
    assert.equal(response.status, 500);
    assert.equal(sends.length, 0);
  } else if (denied) {
    assert.equal(response.status, 200);
    assert.equal(sends.length, 0);
    assert.equal(completions.length, 0);
  } else {
    assert.equal(response.status, 200, JSON.stringify(result));
    const channel = sms && !phoneOptOut ? 'sms' : 'email';
    assert.equal(sends.length, legacy && sms ? 2 : 1);
    assert.equal(claims[0].p_phase, phase);
    assert.equal(claims[0].p_channel, legacy ? 'email' : channel);
    assert.equal(completions.length, sends.length);
    assert.ok(completions.every(c => c.p_state === 'accepted' && c.p_phase === phase));
    const body = sends[0].url.includes('twilio')
      ? new URLSearchParams(sends[0].options.body).get('Body') : JSON.parse(sends[0].options.body).text;
    assert.ok(body.includes('https://app.example.invalid/help/stay/'));
    assert.ok(body.includes(legacy ? 'How is your stay going?' : phase === 'arrival' ? 'How are you settling in?' : 'How was your first night?'));
  }
}

for (const [name, options] of [
  ['arrival email and correct help link', {}],
  ['day-two wording and phase', { phase: 'midstay' }],
  ['one SMS channel when available', { sms: true }],
  ['email fallback when phone is opted out', { sms: true, phoneOptOut: true }],
  ['held send claim prevents provider dispatch', { denied: true }],
  ['malformed candidate response stops sends', { malformedCandidates: true }],
  ['legacy channel preferences preserved', { sms: true, legacy: true }],
]) {
  await scenario(options);
  console.log('PASS:', name);
}
