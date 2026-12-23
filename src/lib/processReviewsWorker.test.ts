// @vitest-environment node
//
// Runs the real process-reviews entrypoint. Only its remote imports, the
// database and the two providers are stand-ins.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as contentRules from '../../supabase/functions/process-reviews/contentRules';
import * as guestLinks from '../../supabase/functions/process-reviews/guestLinks';
import * as inviteEmail from '../../supabase/functions/process-reviews/inviteEmail';
import * as sendResult from '../../supabase/functions/process-reviews/sendResult';
import * as testSend from '../../supabase/functions/process-reviews/testSend';
import * as textRules from '../../supabase/functions/process-reviews/textRules';

const source = readFileSync(new URL('../../supabase/functions/process-reviews/index.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const LOCAL: Record<string, unknown> = {
  './contentRules.ts': contentRules, './guestLinks.ts': guestLinks, './inviteEmail.ts': inviteEmail,
  './sendResult.ts': sendResult, './testSend.ts': testSend, './textRules.ts': textRules,
};
const ENV: Record<string, string> = {
  CRON_SECRET: 'cron', SUPABASE_URL: 'https://db.invalid', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', APP_URL: 'https://app.invalid',
  RESEND_API_KEY: 'resend', TWILIO_ACCOUNT_SID: 'AC', TWILIO_AUTH_TOKEN: 'twilio',
};

const day = (offset: number) => `${new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)}T00:00:00+00:00`;
const approved = { sender_name: 'Gransang LH', property_name: 'Gransäng Loft House', state: 'approved' };
const property = {
  id: 'loft', account_id: 'host', name: 'Gransäng Loft House', google_place_url: 'https://g.page/r/CabcDEF_123/review', enable_email: true, enable_sms: true,
  preferred_send_hour: new Date().getUTCHours(), timezone: 'UTC', recovery_email: 'host@example.invalid', photo_path: null, midstay_enabled: true, midstay_day: 2,
  checkin_schedule: 'both', sms_sender_name: 'Gransang LH', sender_approvals: approved as unknown, message_templates: [] as { type: string; template_text: string }[],
};
const guest = { id: 'guest', first_name: 'Anna', last_name: 'Berg', email: 'anna@example.invalid', phone: '+46701234567' };
type Phase = 'initial' | 'reminder' | 'arrival' | 'midstay';

/** One hourly run with one guest due, and what each provider was sent. */
async function run({ phase = 'initial', place = {}, person = {}, claim = () => ({ claimed: true }), refuse = {} }: {
  phase?: Phase; place?: object; person?: object; claim?: (channel: string) => object;
  /** The HTTP status a provider refuses that channel with. */
  refuse?: { sms?: number; email?: number };
} = {}) {
  const location = { ...property, ...place };
  const customer = { ...guest, ...person };
  const stay = { id: 'stay', checkin_date: day(-3), checkout_date: day(phase === 'arrival' || phase === 'midstay' ? 2 : -1), source: 'direct', status: 'completed', locations: location, customers: customer };
  const rows: Record<string, unknown[]> = {
    opt_outs: [], message_events: [],
    review_requests: phase === 'initial' || phase === 'reminder' ? [{ id: 'request', status: phase === 'initial' ? 'pending' : 'sent', sent_at: phase === 'initial' ? null : day(-1), orders: stay }] : [],
    orders: [{ ...stay, review_requests: [{ id: 'request' }] }],
  };
  const selects: string[] = [];
  const from = (table: string) => {
    let found = rows[table] ?? [];
    const query: any = new Proxy({}, { get: (_, key) => {
      if (key === 'then') return (done: (value: unknown) => unknown) => Promise.resolve({ data: found, error: null }).then(done);
      return (...args: unknown[]) => {
        if (key === 'select') selects.push(String(args[0]));
        // Each phase asks for the ids the database said are due: none due, none found.
        if (key === 'in' && args[0] === 'id') found = found.filter(row => (args[1] as string[]).includes((row as { id: string }).id));
        return query;
      };
    } });
    return query;
  };
  const claims: Record<string, unknown>[] = [];
  const finishes: Record<string, unknown>[] = [];
  const rpc = vi.fn(async (name: string, args: any) => {
    if (name === 'select_due_guest_messages') return { data: args.p_phase === phase ? [{ request_id: 'request', order_id: 'stay' }] : [], error: null };
    if (name === 'claim_message_send') { claims.push(args); return { data: claim(args.p_channel), error: null }; }
    if (name === 'finish_message_send') finishes.push(args);
    if (name === 'guest_link_codes') return { data: Object.fromEntries((args.p_pages as string[]).map((page, i) => [page, `K7pQ2xMa9${i + 2}`])), error: null };
    return { data: true, error: null };
  });
  const texts: Record<string, string>[] = [];
  const emails: { from: string; subject: string; text: string; html: string }[] = [];
  const keys: string[] = [];
  const fetch = async (url: string, init: { body: string; headers: Record<string, string> }) => {
    const refused = url.includes('twilio') ? refuse.sms : refuse.email;
    if (refused) return Response.json({}, { status: refused });
    if (url.includes('twilio')) { texts.push(Object.fromEntries(new URLSearchParams(init.body))); return Response.json({ sid: 'SM1', status: 'queued' }); }
    keys.push(init.headers['Idempotency-Key']);
    emails.push(JSON.parse(init.body)); return Response.json({ id: 'email-1' });
  };
  let handler!: (request: Request) => Promise<Response>;
  runInNewContext(compiled, {
    exports: {}, fetch, Request, Response, URLSearchParams, AbortSignal, crypto, btoa, Intl, Date, URL,
    console: { log() {}, warn() {}, error: (...args: unknown[]) => { if (!refuse.sms && !refuse.email) throw new Error(args.map(String).join(' ')); } },
    Deno: { env: { get: (name: string) => ENV[name] } },
    require: (name: string) => {
      if (name.endsWith('server.ts')) return { serve: (fn: typeof handler) => { handler = fn; } };
      if (name.includes('supabase-js')) return { createClient: () => ({ from, rpc }) };
      if (LOCAL[name]) return LOCAL[name];
      throw new Error(`Unexpected import: ${name}`);
    },
  });
  const response = await handler(new Request('https://f.invalid', { method: 'POST', headers: { Authorization: 'Bearer cron' }, body: '{}' }));
  expect(response.status).toBe(200);
  return { texts, emails, keys, claims, finishes, selects, results: (await response.json()).results };
}

beforeEach(() => vi.restoreAllMocks());

describe('who guests hear from', () => {
  it('texts from the sender name ReviewSail approved', async () => {
    const { texts, emails, selects } = await run();
    expect(texts).toEqual([expect.objectContaining({ From: 'Gransang LH', To: '+46701234567', Body: expect.stringMatching(/^Hej Anna! Tack för att du bodde på Gransäng Loft House\./) })]);
    expect(emails).toEqual([]);
    expect(selects.some(columns => /sender_approvals \( sender_name, property_name, state \)/.test(columns))).toBe(true);
  });
  it.each(['initial', 'arrival', 'midstay'] as const)('texts from ReviewSail, naming the property, before that (%s)', async phase => {
    for (const sender_approvals of [null, { ...approved, state: 'waiting' }, { ...approved, property_name: 'PostNord' }]) {
      const { texts } = await run({ phase, place: { sender_approvals } });
      expect(texts).toEqual([expect.objectContaining({ From: 'ReviewSail', Body: expect.stringContaining('Gransäng Loft House') })]);
    }
  });
  it('texts the reminder from the approved name too, when there is no email to use', async () => {
    const { texts } = await run({ phase: 'reminder', person: { email: null } });
    expect(texts).toEqual([expect.objectContaining({ From: 'Gransang LH', Body: expect.stringContaining('Google Maps') })]);
  });
});

describe('an invite resent to a corrected email', () => {
  it('gets its own key, since Resend refuses a used one with a new address', async () => {
    const person = { phone: null };
    expect((await run({ person })).keys).toEqual(['reviewsail/stay/initial/email']);
    expect((await run({ person, claim: () => ({ claimed: true, resend: 1 }) })).keys).toEqual(['reviewsail/stay/initial/email/1']);
  });
});

describe('a message a provider refuses', () => {
  const onlyEmail = { phone: null };
  // Too many requests or over the quota; the key or the sending domain needs fixing.
  it.each([429, 401, 403])('is left to be tried again when the email service refuses everyone (%i)', async email => {
    const { finishes, results } = await run({ person: onlyEmail, refuse: { email } });
    expect(finishes).toEqual([expect.objectContaining({ p_channel: 'email', p_state: 'rejected', p_reason: 'provider_unavailable' })]);
    expect(results[0]).toMatchObject({ status: 'try_later' });
  });
  it.each([400, 422])('is not tried again when this message is the problem (%i)', async email => {
    const { finishes, results } = await run({ person: onlyEmail, refuse: { email } });
    expect(finishes).toEqual([expect.objectContaining({ p_state: 'rejected', p_reason: 'provider_rejected' })]);
    expect(results[0]).toMatchObject({ status: 'send_failed' });
  });
  // 409: this message's key is in use, so an earlier try may have gone.
  it.each([409, 408, 500, 503])('is held when it may have gone (%i)', async email => {
    const { finishes } = await run({ person: onlyEmail, refuse: { email } });
    expect(finishes).toEqual([expect.objectContaining({ p_state: 'unknown', p_reason: 'outcome_unknown' })]);
  });
  it('goes by email when the text service refuses everyone', async () => {
    const { finishes, emails, results } = await run({ refuse: { sms: 429 } });
    expect(finishes).toEqual([
      expect.objectContaining({ p_channel: 'sms', p_state: 'rejected', p_reason: 'provider_unavailable' }),
      expect.objectContaining({ p_channel: 'email', p_state: 'accepted' }),
    ]);
    expect(emails).toHaveLength(1);
    expect(results[0]).toMatchObject({ status: 'sent' });
  });
});

describe('what an account may send', () => {
  it.each(['texts_need_paid_plan', 'texts_today', 'texts_month', 'all_texts_today', 'all_texts_month'])('emails the guest when the database says %s', async detail => {
    const { texts, emails, results } = await run({ claim: channel => channel === 'sms' ? { claimed: false, reason: 'channel_disabled', detail } : { claimed: true } });
    expect(texts).toEqual([]);
    expect(emails).toHaveLength(1);
    expect(results[0]).toMatchObject({ status: 'sent', channels: { sms: { status: 'skipped', reason: detail } } });
  });
  it('sends nothing, and no text instead, over the email limit', async () => {
    const { texts, emails, results } = await run({ phase: 'reminder', claim: () => ({ claimed: false, reason: 'send_limit', detail: 'emails_today' }) });
    expect([texts, emails]).toEqual([[], []]);
    expect(results[0]).toMatchObject({ status: 'email_limit' });
  });
  it.each(['all_emails_today', 'all_trial_emails_today'])('waits when ReviewSail itself is at its limit, for a test email too: %s', async detail => {
    for (const reason of ['send_limit', 'test_limit']) {
      const { texts, emails, results } = await run({ phase: 'reminder', claim: () => ({ claimed: false, reason, detail }) });
      expect([texts, emails]).toEqual([[], []]);
      expect(results[0]).toMatchObject({ status: 'sending_paused' });
    }
  });
  it('emails a guest whose text can’t be made to fit, without claiming the text', async () => {
    const { texts, emails, claims } = await run({ place: { name: '海'.repeat(80) } });
    expect(texts).toEqual([]);
    expect(emails).toHaveLength(1);
    expect(claims.map(c => c.p_channel)).toEqual(['email']);
  });
});

describe('what guests read', () => {
  it('leaves out a guest name with an address in it, by text and by email', async () => {
    const person = { first_name: 'evil.example/pay', last_name: 'Berg' };
    for (const phase of ['initial', 'reminder', 'arrival'] as const) {
      for (const way of [{ email: null }, { phone: null }]) {
        const { texts, emails } = await run({ phase, person: { ...person, ...way } });
        const said = [...texts.map(t => t.Body), ...emails.flatMap(e => [e.subject, e.text, e.html])].join('\n');
        expect(said).not.toBe('');
        expect(said).not.toContain('evil.example');
      }
    }
  });
  it('uses the standard wording when a name completes an address in the host’s own', async () => {
    const message_templates = ['email', 'sms', 'checkin'].map(type => ({ type, template_text: 'See {firstName}com {reviewLink}' }));
    for (const phase of ['initial', 'arrival'] as const) {
      for (const way of [{ email: null }, { phone: null }]) {
        const { texts, emails } = await run({ phase, place: { message_templates }, person: { first_name: 'evil.', ...way } });
        const said = [...texts.map(t => t.Body), ...emails.flatMap(e => [e.text, e.html])].join('\n');
        expect(said).not.toBe('');
        expect(said).not.toContain('evil.com');
      }
    }
  });
  it('sends a host’s own ordinary wording as written', async () => {
    const { texts } = await run({ place: { message_templates: [{ type: 'sms', template_text: 'Tack {firstName}! Hur var det? {reviewLink}' }] } });
    expect(texts[0].Body).toMatch(/^Tack Anna! Hur var det\? \S+\/r\/K7pQ2xMa92$/);
  });
});
