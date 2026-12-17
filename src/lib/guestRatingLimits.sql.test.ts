// @vitest-environment node
//
// Runs the real function behind a property's poster and a guest's own link in
// PGlite, and counts what one network and one property can add.
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const MIGRATIONS = resolve(__dirname, '../../supabase/migrations');
const file = (suffix: string) =>
  readFileSync(resolve(MIGRATIONS, readdirSync(MIGRATIONS).find(name => name.endsWith(suffix))!), 'utf8');
/** Everything from one statement's first words to the end of another, as a migration wrote it. */
const part = (suffix: string, from: string, to: string) => {
  const text = file(suffix), start = text.indexOf(from), end = text.indexOf(to, start);
  if (start < 0 || end < 0) throw new Error(`${from} not found in ${suffix}`);
  return text.slice(start, end + to.length);
};

const SCHEMA = `
  CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;
  CREATE SCHEMA private; CREATE SCHEMA guest_feedback_api;
  GRANT USAGE ON SCHEMA public, guest_feedback_api TO anon;
  CREATE TABLE public.accounts (id uuid PRIMARY KEY, name text, subscription_status text);
  CREATE TABLE public.locations (id uuid PRIMARY KEY, account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
    name text, google_place_url text, recovery_email text, timezone text DEFAULT 'UTC');
  CREATE TABLE public.customers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), account_id uuid, first_name text, last_name text, email text);
  CREATE TABLE public.orders (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), location_id uuid, customer_id uuid, checkout_date timestamptz, status text);
  CREATE TABLE public.review_requests (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid, status text, origin text);
  CREATE TABLE public.guest_feedback (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), request_id uuid, location_id uuid, kind text, star_rating integer,
    feedback_text text, guest_name text, guest_email text, created_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE private.stay_issues (feedback_id uuid);
  -- What the rest of the migration touches.
  CREATE TABLE private.guest_sends (claim_token uuid, account_id uuid, channel text, claimed_at timestamptz);
  CREATE TABLE private.operator_notices (id uuid, kind text, account_id uuid, location_id uuid, detail text, state text, attempts integer, claimed_at timestamptz, last_sent_at timestamptz);
  CREATE TABLE private.account_actions (account_id uuid, kind text, created_at timestamptz);
  CREATE FUNCTION private.sending_limits(uuid) RETURNS TABLE (emails_per_day integer, texts_per_day integer, texts_per_month integer,
    emails_today integer, texts_today integer, texts_this_month integer) LANGUAGE sql AS 'SELECT 0,0,0,0,0,0';
  CREATE FUNCTION private.send_limit_reached(p_account_id uuid, p_channel text) RETURNS text LANGUAGE sql AS 'SELECT NULL::text';
  CREATE FUNCTION private.count_guest_send(p_account_id uuid, p_channel text, p_claim_token uuid) RETURNS text LANGUAGE sql AS 'SELECT NULL::text';
  CREATE FUNCTION public.take_daily_allowance(p_account_id uuid, p_kind text) RETURNS jsonb LANGUAGE sql AS 'SELECT NULL::jsonb';
`;
const HOST = '00000000-0000-4000-8000-00000000000a';
const LOFT = '00000000-0000-4000-8000-0000000000c1';
const INN = '00000000-0000-4000-8000-0000000000c2';

let db: PGlite;
const value = async <T = any>(sql: string, params: unknown[] = []) => Object.values((await db.query<any>(sql, params)).rows[0])[0] as T;
/** From that network, as a guest who isn't signed in. Headers as Cloudflare sets them. */
const from = async (address: string | null, work: () => Promise<any>) => {
  await db.query(`SELECT set_config('request.headers', $1, false)`, [address === null ? '' : JSON.stringify({ 'cf-connecting-ip': address, 'x-forwarded-for': '9.9.9.9' })]);
  await db.exec('SET ROLE anon');
  try { return await work(); } finally { await db.exec('RESET ROLE'); }
};
const save = (mode: string, target: string, stars: number | null, text: string | null) => value<any>(
  'SELECT guest_feedback_api.save_guest_feedback($1,$2,gen_random_uuid(),$3,$4,null,null)', [mode, target, stars, text]);
const rate = async (address: string | null, location = LOFT) => (await from(address, () => save('property', location, 5, null))).status;
const complain = async (address: string | null, location = LOFT) => (await from(address, () => save('property', location, 1, 'Cold'))).status;
const times = async (count: number, act: (n: number) => Promise<string>) => {
  const seen: string[] = [];
  for (let n = 0; n < count; n += 1) seen.push(await act(n));
  return seen.filter(status => status === 'accepted').length;
};
const later = (ago: string) => db.exec(`UPDATE public.guest_feedback SET created_at=created_at-interval '${ago}';
  UPDATE private.feedback_senders SET created_at=created_at-interval '${ago}'`);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SCHEMA);
  await db.exec(part('_durable_guest_feedback.sql', 'create table private.feedback_submission_receipts', ');\n'));
  await db.exec(part('_durable_guest_feedback.sql', 'create function private.feedback_gate_location', '$$;'));
  await db.exec(`CREATE FUNCTION private.save_feedback_or_issue(p_mode text, p_target_id uuid, p_submission_id uuid, p_star_rating integer, p_feedback_text text,
    p_guest_name text, p_guest_email text, p_issue boolean) RETURNS jsonb LANGUAGE sql AS 'SELECT NULL::jsonb'`);
  await db.exec(part('_help_poster_asks_no_contact.sql', 'CREATE OR REPLACE FUNCTION private.save_feedback_or_issue', '$function$;'));
  await db.exec(`CREATE FUNCTION guest_feedback_api.save_guest_feedback(p_mode text,p_target_id uuid,p_submission_id uuid,p_star_rating integer,p_feedback_text text,p_guest_name text,p_guest_email text)
    RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$ SELECT private.save_feedback_or_issue(p_mode,p_target_id,p_submission_id,p_star_rating,p_feedback_text,p_guest_name,p_guest_email,false) $$`);
  await db.exec(file('_overall_limits_and_guest_ratings.sql'));
}, 60_000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('RESET ROLE; TRUNCATE public.accounts, public.customers, public.orders, public.review_requests, public.guest_feedback, private.feedback_senders CASCADE');
  await db.query(`INSERT INTO public.accounts(id,name) VALUES ($1,'Host')`, [HOST]);
  await db.query(`INSERT INTO public.locations(id,account_id,name) VALUES ($1,$2,'Loft'),($3,$2,'Inn')`, [LOFT, HOST, INN]);
});

describe('a property’s poster', () => {
  it('takes 20 ratings a day from one network, and then others’ still', async () => {
    expect(await times(25, () => rate('203.0.113.7'))).toBe(20);
    expect(await rate('203.0.113.8')).toBe('accepted');
    expect(await rate('203.0.113.7', INN)).toBe('accepted');
  });
  it('takes 8 problems a day from one network', async () => {
    expect(await times(12, () => complain('203.0.113.7'))).toBe(8);
    expect(await complain('203.0.113.8')).toBe('accepted');
    expect(await rate('203.0.113.7')).toBe('accepted');
  });
  it('takes 40 ratings and 20 problems a day in all, and ratings never use up the problems', async () => {
    expect(await times(50, n => rate(`198.51.100.${n}`))).toBe(40);
    expect(await times(25, n => complain(`198.51.100.${100 + n}`))).toBe(20);
  });
  it('opens again a day later', async () => {
    await times(20, () => rate('203.0.113.7'));
    await later('23 hours');
    expect(await rate('203.0.113.7')).toBe('rate_limited');
    await later('2 hours');
    expect(await rate('203.0.113.7')).toBe('accepted');
  });
  it('takes one home’s many IPv6 addresses as one network', async () => {
    expect(await times(25, n => rate(`2001:db8:1:2::${(n + 1).toString(16)}`))).toBe(20);
    expect(await rate('2001:db8:1:3::1')).toBe('accepted');
  });
  it.each([null, 'not an address', ''])('still works, by property, when the network is unknown (%s)', async address => {
    expect(await times(45, () => rate(address))).toBe(40);
  });
  it('doesn’t count a repeat of the same submission', async () => {
    const id = crypto.randomUUID();
    const again = () => from('203.0.113.7', () => value<any>('SELECT guest_feedback_api.save_guest_feedback($1,$2,$3,5,null,null,null)', ['property', LOFT, id]));
    expect((await again()).status).toBe('accepted');
    expect((await again()).status).toBe('duplicate');
    expect(await value('SELECT count(*)::int FROM private.feedback_senders')).toBe(1);
  });
  it('keeps no address, only a code that differs per property, and for a day', async () => {
    await rate('203.0.113.7'); await rate('203.0.113.7', INN);
    const rows = (await db.query<any>(`SELECT to_jsonb(s) AS row, encode(network,'hex') AS code FROM private.feedback_senders s`)).rows;
    expect(JSON.stringify(rows)).not.toContain('203.0.113');
    expect(new Set(rows.map(row => row.code)).size).toBe(2);
    await later('25 hours');
    await rate('203.0.113.9', INN);
    expect(await value('SELECT count(*)::int FROM private.feedback_senders')).toBe(1);
  });
  it('keeps those codes out of reach', async () => {
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await db.exec(`SET ROLE ${role}`);
      await expect(db.query('SELECT * FROM private.feedback_senders')).rejects.toThrow(/permission denied/);
      await db.exec('RESET ROLE');
    }
  });
});

describe('a guest’s own link', () => {
  it('takes 5 an hour and 10 a day', async () => {
    const customer = await value<string>(`INSERT INTO public.customers(account_id,first_name) VALUES ($1,'Anna') RETURNING id`, [HOST]);
    const order = await value<string>(`INSERT INTO public.orders(location_id,customer_id,checkout_date,status) VALUES ($1,$2,now(),'completed') RETURNING id`, [LOFT, customer]);
    const request = await value<string>(`INSERT INTO public.review_requests(order_id,status,origin) VALUES ($1,'sent','invite') RETURNING id`, [order]);
    const answer = async () => (await from('203.0.113.7', () => save('request', request, 4, null))).status;
    expect(await times(7, answer)).toBe(5);
    await later('2 hours');
    expect(await times(7, answer)).toBe(5);
    await later('2 hours');
    expect(await answer()).toBe('rate_limited');
    await later('21 hours');
    expect(await answer()).toBe('accepted');
  });
});
