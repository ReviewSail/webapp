// @vitest-environment node
//
// Runs the real sending-limits migration in PGlite, on top of the sending
// functions production runs today, against the tables they touch.
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CONTACT_DETAILS, GOOGLE_LINKS, ORDINARY_WORDS, OTHER_LINKS } from './contentRuleCases';

const MIGRATIONS = resolve(__dirname, '../../supabase/migrations');
const file = (suffix: string) =>
  readFileSync(resolve(MIGRATIONS, readdirSync(MIGRATIONS).find(name => name.endsWith(suffix))!), 'utf8');
/** One function's definition, as a migration wrote it. */
const fn = (suffix: string, name: string) => {
  const match = file(suffix).match(new RegExp(`create (?:or replace )?function public\\.${name}\\s*\\([\\s\\S]*?\\bas\\s+(\\$\\w*\\$)[\\s\\S]*?\\1;`, 'i'));
  if (!match) throw new Error(`${name} not found in ${suffix}`);
  return match[0];
};

const SCHEMA = `
  CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;
  CREATE SCHEMA auth; CREATE SCHEMA private;
  GRANT USAGE ON SCHEMA public TO authenticated, service_role; GRANT USAGE ON SCHEMA private TO service_role;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA auth TO authenticated;
  CREATE TABLE private.known_timezones (name text PRIMARY KEY);
  INSERT INTO private.known_timezones VALUES ('UTC'), ('Europe/Stockholm');
  CREATE TABLE private.stay_issues (feedback_id uuid);
  CREATE TABLE private.sending_health (singleton boolean PRIMARY KEY DEFAULT true, alert_email text);
  GRANT SELECT ON ALL TABLES IN SCHEMA private TO service_role;

  CREATE TABLE public.accounts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, subscription_status text DEFAULT 'inactive');
  CREATE TABLE public.users (id uuid PRIMARY KEY, account_id uuid REFERENCES public.accounts(id) ON DELETE CASCADE,
    role text DEFAULT 'admin', email text, created_at timestamptz DEFAULT now());
  CREATE TABLE public.account_deletions (account_id uuid, state text);
  CREATE TABLE public.locations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
    name text NOT NULL, google_place_url text, timezone text DEFAULT 'UTC', enable_email boolean DEFAULT true, enable_sms boolean DEFAULT true,
    preferred_send_hour integer DEFAULT 10, midstay_enabled boolean DEFAULT true, midstay_day integer DEFAULT 2, checkin_schedule text DEFAULT 'both',
    usual_arrival time DEFAULT '16:00', usual_checkout time DEFAULT '11:00', sms_sender_name text);
  CREATE TABLE public.message_templates (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE, type text, template_text text NOT NULL);
  CREATE TABLE public.customers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
    first_name text DEFAULT 'Anna', last_name text DEFAULT '', email text, phone text);
  CREATE TABLE public.orders (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
    account_id uuid, customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE, status text DEFAULT 'completed', source text DEFAULT 'direct',
    checkin_date timestamptz, checkout_date timestamptz NOT NULL, expected_arrival time, external_reference text,
    midstay_sent boolean DEFAULT false, midstay_sent_at timestamptz, created_at timestamptz DEFAULT now());
  CREATE TABLE public.review_requests (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
    status text DEFAULT 'pending', sent_at timestamptz);
  CREATE TABLE public.guest_feedback (id uuid PRIMARY KEY, request_id uuid);
  CREATE TABLE public.invitations (id uuid PRIMARY KEY, account_id uuid, status text);
  CREATE TABLE private.feedback_submission_receipts (submission_id uuid);
  CREATE TABLE public.message_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), request_id uuid NOT NULL REFERENCES public.review_requests(id) ON DELETE CASCADE,
    event_type text NOT NULL, created_at timestamptz DEFAULT now());
  CREATE TABLE public.opt_outs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text, phone text);
  CREATE TABLE public.message_send_attempts (
    order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE, phase text NOT NULL, channel text NOT NULL,
    request_id uuid REFERENCES public.review_requests(id) ON DELETE SET NULL, claim_token uuid NOT NULL UNIQUE,
    state text NOT NULL DEFAULT 'started', provider_id text, reason text, started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
    destination_country text, segments integer, cost_estimate_usd numeric,
    delivery_status text, delivery_error text, PRIMARY KEY (order_id, phase, channel));
  CREATE FUNCTION public.get_current_account_id() RETURNS uuid LANGUAGE sql SECURITY DEFINER STABLE
    SET search_path TO 'public' AS $$ select account_id from public.users where id = auth.uid(); $$;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO service_role;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.locations, public.message_templates, public.orders, public.customers TO authenticated;
  ALTER TABLE public.locations ENABLE ROW LEVEL SECURITY;
  CREATE POLICY own ON public.locations FOR ALL TO authenticated
    USING (account_id = public.get_current_account_id()) WITH CHECK (account_id = public.get_current_account_id());
  CREATE FUNCTION public.stay_looks_like_airbnb(p_source text, p_email text, p_reference text)
    RETURNS boolean LANGUAGE sql AS $$ SELECT p_source = 'airbnb' $$;
`;

const HOST = '00000000-0000-4000-8000-00000000000a';
const RIVAL = '00000000-0000-4000-8000-00000000000b';
const HOST_ADMIN = '00000000-0000-4000-8000-0000000000a1';
const RIVAL_ADMIN = '00000000-0000-4000-8000-0000000000b1';
const LOFT = '00000000-0000-4000-8000-0000000000c1';
const INN = '00000000-0000-4000-8000-0000000000c2';
const LINK = 'https://search.google.com/local/writereview?placeid=ChIJJ-BGbwoFWkYRU1tNih_tq3c';

let db: PGlite;
const one = async <T = any>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];
const all = async <T = any>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;
const value = async <T = any>(sql: string, params: unknown[] = []) => Object.values(await one<any>(sql, params))[0] as T;
const fails = async (sql: string, params: unknown[] = []) => {
  try { await db.query(sql, params); } catch (error) { return (error as Error).message; }
  throw new Error(`Expected to fail: ${sql}`);
};
const as = async <T>(role: string, uid: string, work: () => Promise<T>): Promise<T> => {
  await db.query(`SELECT set_config('test.uid', $1, false)`, [uid]);
  await db.exec(`SET ROLE ${role}`);
  try { return await work(); } finally { await db.exec('RESET ROLE'); }
};

let guest = 0;
/** A stay that checked out yesterday, at the hour its first message may go. */
const stay = async (location = LOFT, contact: { email?: string | null; phone?: string | null; source?: string } = {}) => {
  guest += 1;
  const account = await value<string>('SELECT account_id FROM public.locations WHERE id=$1', [location]);
  const email = contact.email === undefined ? `guest${guest}@example.com` : contact.email;
  const phone = contact.phone === undefined ? `+4670${String(1000000 + guest)}` : contact.phone;
  const customer = await value<string>('INSERT INTO public.customers(account_id,email,phone) VALUES ($1,$2,$3) RETURNING id', [account, email, phone]);
  const order = await value<string>(`INSERT INTO public.orders(location_id,account_id,customer_id,source,checkin_date,checkout_date)
    VALUES ($1,$2,$3,$4,date_trunc('day',now())-interval '3 days',date_trunc('day',now())-interval '1 day') RETURNING id`,
  [location, account, customer, contact.source ?? 'direct']);
  const request = await value<string>('INSERT INTO public.review_requests(order_id) VALUES ($1) RETURNING id', [order]);
  return { order, request, email, phone };
};
type Stay = Awaited<ReturnType<typeof stay>>;
const claim = async (s: Stay, channel: 'email' | 'sms', token: string = crypto.randomUUID(), phase = 'initial') =>
  as('service_role', '', () => value<any>('SELECT public.claim_message_send($1,$2,$3,$4,$5,$6,true)',
    [s.order, s.request, phase, channel, token, channel === 'email' ? s.email : s.phone]));
const finish = async (s: Stay, channel: 'email' | 'sms', token: string, state: string, reason: string | null = null) =>
  as('service_role', '', () => value<boolean>('SELECT public.finish_message_send($1,$2,$3,$4,$5,$6,$7)',
    [s.order, 'initial', channel, token, state, state === 'accepted' ? 'id' : null, reason]));
const plan = (account: string, status: string) => db.query('UPDATE public.accounts SET subscription_status=$2 WHERE id=$1', [account, status]);
/** Sends already counted for an account. */
const used = (account: string, channel: string, count: number, ago = '1 hour') => db.query(
  `INSERT INTO private.guest_sends(claim_token,account_id,channel,claimed_at)
   SELECT gen_random_uuid(),$1,$2,now()-$4::interval FROM generate_series(1,$3)`, [account, channel, count, ago]);
const due = async (textsReady = true) => (await as('service_role', '', () => all<{ order_id: string }>(
  `SELECT order_id FROM public.select_due_guest_messages('initial',true,$1,50,date_trunc('day',now())+interval '10 hours')`, [textsReady]))).map(r => r.order_id);
const approval = (location = LOFT) => one<{ sender_name: string; property_name: string; state: string } | undefined>(
  'SELECT sender_name,property_name,state FROM public.sender_approvals WHERE location_id=$1', [location]);
const notice = () => as('service_role', '', () => value<any>('SELECT public.claim_operator_notice_v1()'));
const noticeSent = (token: string, sent = true) => as('service_role', '', () => value<boolean>('SELECT public.finish_operator_notice_v1($1,$2)', [token, sent]));

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SCHEMA);
  for (const [suffix, name] of [
    ['_google_follow_up.sql', 'has_review_link'],
    ['_upcoming_guest_messages.sql', 'property_day'],
    ['_texts_channel_rules.sql', 'phone_e164'],
    ['_texts_channel_rules.sql', 'can_text_number'],
    ['_account_deletion_and_leaving.sql', 'message_send_is_due'],
    ['_arrival_guest_help.sql', 'finish_message_send'],
    ['_no_repeat_message_same_day.sql', 'claim_message_send'],
    ['_email_bounces_reach_backup.sql', 'select_due_guest_messages'],
  ]) await db.exec(fn(suffix, name));
  // As production is on the day: one paying host with a sender name already in use.
  await db.query(`INSERT INTO public.accounts(id,name,subscription_status) VALUES ($1,'Host','active'),($2,'Rival','inactive')`, [HOST, RIVAL]);
  await db.query(`INSERT INTO public.locations(id,account_id,name,google_place_url,sms_sender_name) VALUES
    ($1,$2,'Gransäng Loft House',$3,'Gransang LH'),($4,$5,'Main Location',null,null)`, [LOFT, HOST, LINK, INN, RIVAL]);
  const sent = await stay();
  await db.query(`INSERT INTO public.message_send_attempts(order_id,request_id,phase,channel,claim_token,state,provider_id,started_at)
    VALUES ($1,$2,'initial','email',gen_random_uuid(),'accepted','id',now()-interval '2 days')`, [sent.order, sent.request]);
  await db.exec(file('_sending_limits_and_sender_approval.sql'));
  await db.exec(file('_team_records_and_daily_limits.sql'));
  await db.exec(file('_overall_limits_and_guest_ratings.sql'));
  await db.exec(file('_resend_to_corrected_address.sql'));
  await db.exec(file('_retry_temporary_refusals.sql'));
  await db.exec(file('_reply_drafts_by_plan.sql'));
}, 60_000);
afterAll(async () => { await db?.close(); });

describe('on the day it is applied', () => {
  it('keeps the sender name a paying host already uses', async () => {
    expect(await approval()).toEqual({ sender_name: 'Gransang LH', property_name: 'Gransäng Loft House', state: 'approved' });
    await db.query(`UPDATE private.sending_health SET alert_email='operator@example.com'`);
    expect(await notice()).toBeNull();
  });
  it('counts what was sent before it', async () => {
    expect(await value('SELECT count(*)::int FROM private.guest_sends WHERE account_id=$1', [HOST])).toBe(1);
  });
});

describe('the rules', () => {
  beforeEach(async () => {
    await db.exec(`RESET ROLE; TRUNCATE public.accounts, private.sending_health, public.opt_outs CASCADE;
      INSERT INTO private.sending_health(alert_email) VALUES ('operator@example.com');
      UPDATE private.overall_limits SET guest_emails_per_day=10000, trial_emails_per_day=10000, texts_per_day=10000, texts_per_month=10000,
        invites_per_day=10000, reply_drafts_per_day=10000, app_feedback_per_day=10000`);
    await db.query(`INSERT INTO public.accounts(id,name,subscription_status) VALUES ($1,'Host','active'),($2,'Rival','active')`, [HOST, RIVAL]);
    await db.query(`INSERT INTO public.users(id,account_id,email) VALUES ($1,$2,'host@example.com'),($3,$4,'rival@example.com')`,
      [HOST_ADMIN, HOST, RIVAL_ADMIN, RIVAL]);
    await db.query(`INSERT INTO public.locations(id,account_id,name) VALUES ($1,$2,'Gransäng Loft House'),($3,$4,'Sea Inn')`, [LOFT, HOST, INN, RIVAL]);
  });

  describe('what a host may write', () => {
    it.each(CONTACT_DETAILS)('finds contact details in %j', async text =>
      expect(await value('SELECT public.has_contact_details($1)', [text])).toBe(true));
    it.each(ORDINARY_WORDS)('leaves %j alone', async text =>
      expect(await value('SELECT public.has_contact_details($1)', [text])).toBe(false));
    it.each(GOOGLE_LINKS)('takes the Google link %s', async url =>
      expect(await value('SELECT public.has_review_link($1)', [url])).toBe(true));
    it.each(OTHER_LINKS)('does not take %s for a Google link', async url =>
      expect(await value('SELECT public.has_review_link($1)', [url])).toBe(false));
    it('reads nothing as nothing', async () => {
      expect(await value('SELECT public.has_contact_details(null)')).toBe(false);
      expect(await value('SELECT public.has_review_link(null)')).toBe(false);
    });

    it('is refused when a signed-in host saves it straight to the database', async () => {
      await as('authenticated', HOST_ADMIN, async () => {
        for (const type of ['email', 'sms', 'sms_reminder', 'checkin']) {
          expect(await fails('INSERT INTO public.message_templates(location_id,type,template_text) VALUES ($1,$2,$3)', [LOFT, type, 'Pay at evil.example']))
            .toContain('message_templates_no_contact_details');
          await db.query('INSERT INTO public.message_templates(location_id,type,template_text) VALUES ($1,$2,$3)', [LOFT, type, 'Thanks {firstName}! {reviewLink}']);
        }
        expect(await fails(`UPDATE public.message_templates SET template_text='Call 070-123 45 67'`)).toContain('message_templates_no_contact_details');
        expect(await fails(`UPDATE public.locations SET name='Win at evil.example'`)).toContain('locations_name_no_contact_details');
        expect(await fails('UPDATE public.locations SET name=$1', ['a'.repeat(81)])).toContain('locations_name_length');
        expect(await fails(`UPDATE public.locations SET google_place_url='https://evil.example/login'`)).toContain('locations_google_link');
        await db.query(`UPDATE public.locations SET google_place_url=''`);
        await db.query('UPDATE public.locations SET google_place_url=$1', [LINK]);
      });
    });
    it('is kept to the length of two texts', async () => {
      const insert = 'INSERT INTO public.message_templates(location_id,type,template_text) VALUES ($1,$2,$3)';
      for (const type of ['sms', 'sms_reminder', 'checkin']) {
        expect(await fails(insert, [LOFT, type, 'a'.repeat(321)])).toContain('message_templates_length');
        await db.query(insert, [LOFT, type, 'a'.repeat(320)]);
      }
      expect(await fails(insert, [LOFT, 'email', 'a'.repeat(2001)])).toContain('message_templates_length');
      await db.query(insert, [LOFT, 'email', 'a'.repeat(2000)]);
    });
  });

  describe('texts need a paid plan', () => {
    it('refuses a text on a trial in a way that still lets the email go', async () => {
      await plan(HOST, 'trialing');
      const s = await stay();
      // "channel_disabled" is what the sender already reads as "try email".
      expect(await claim(s, 'sms')).toEqual({ claimed: false, reason: 'channel_disabled', detail: 'texts_need_paid_plan' });
      expect(await claim(s, 'email')).toEqual({ claimed: true });
    });
    it('texts on a paid plan', async () => expect(await claim(await stay(), 'sms')).toEqual({ claimed: true }));
    it('picks trial guests for email only', async () => {
      await plan(HOST, 'trialing');
      const both = await stay();
      await stay(LOFT, { email: null });
      expect(await due()).toEqual([both.order]);
      await plan(HOST, 'active');
      expect(await due()).toHaveLength(2);
    });
  });

  describe('limits per account', () => {
    it('stops texts at 20 in 24 hours and lets the email go', async () => {
      await used(HOST, 'sms', 19);
      const last = await stay();
      const over = await stay();
      expect(await claim(last, 'sms')).toEqual({ claimed: true });
      expect(await claim(over, 'sms')).toEqual({ claimed: false, reason: 'channel_disabled', detail: 'texts_today' });
      expect(await claim(over, 'email')).toEqual({ claimed: true });
    });
    it('stops texts at 150 in 30 days', async () => {
      await used(HOST, 'sms', 150, '29 days');
      expect(await claim(await stay(), 'sms')).toMatchObject({ claimed: false, detail: 'texts_month' });
      await db.query(`UPDATE private.guest_sends SET claimed_at=now()-interval '30 days 1 hour'`);
      expect(await claim(await stay(), 'sms')).toEqual({ claimed: true });
    });
    it.each([['trialing', 30], ['active', 100]])('stops emails on a %s plan at %i in 24 hours, and sends that guest’s later', async (status, limit) => {
      await plan(HOST, status);
      await used(HOST, 'email', limit);
      const s = await stay();
      expect(await claim(s, 'email')).toEqual({ claimed: false, reason: 'send_limit', detail: 'emails_today' });
      expect(await value('SELECT count(*)::int FROM public.message_send_attempts WHERE order_id=$1', [s.order])).toBe(0);
      await db.query(`UPDATE private.guest_sends SET claimed_at=now()-interval '25 hours'`);
      expect(await claim(s, 'email')).toEqual({ claimed: true });
    });
    it('counts sends claimed at the same moment one after the other', async () => {
      // The account's lock is held until the claim commits, so a second claim
      // for it waits, then counts the first.
      const s = await stay();
      await db.exec('BEGIN');
      await claim(s, 'email');
      const held = await value<number>(`SELECT count(*)::int FROM pg_locks WHERE locktype='advisory' AND granted
        AND ((classid::bigint << 32) | objid::bigint) = hashtextextended('account-sends:'||$1,0)`, [HOST]);
      await db.exec('COMMIT');
      expect(held).toBe(1);
    });
    it('counts one account’s sends against that account only', async () => {
      await used(HOST, 'email', 100); await used(HOST, 'sms', 20);
      const s = await stay(INN);
      expect(await claim(s, 'sms')).toEqual({ claimed: true });
    });
    it('still counts a send after its stay is deleted', async () => {
      await used(HOST, 'sms', 19);
      const s = await stay();
      await claim(s, 'sms');
      await as('authenticated', HOST_ADMIN, () => db.query('DELETE FROM public.orders WHERE id=$1', [s.order]));
      expect(await claim(await stay(), 'sms')).toMatchObject({ detail: 'texts_today' });
    });
    it('gives back a send the provider refused, and only that', async () => {
      await used(HOST, 'sms', 19);
      const refused = await stay();
      const token = crypto.randomUUID();
      await claim(refused, 'sms', token);
      await finish(refused, 'sms', token, 'rejected');
      const unknown = await stay();
      const second = crypto.randomUUID();
      expect(await claim(unknown, 'sms', second)).toEqual({ claimed: true });
      await finish(unknown, 'sms', second, 'unknown');
      expect(await claim(await stay(), 'sms')).toMatchObject({ detail: 'texts_today' });
    });
    it('uses the limits ReviewSail set for one account', async () => {
      await db.query('INSERT INTO private.account_limits(account_id,texts_per_day) VALUES ($1,40)', [HOST]);
      await used(HOST, 'sms', 39);
      expect(await claim(await stay(), 'sms')).toEqual({ claimed: true });
      expect(await claim(await stay(), 'sms')).toMatchObject({ detail: 'texts_today' });
      await used(HOST, 'email', 100);
      expect(await claim(await stay(), 'email')).toMatchObject({ detail: 'emails_today' });
    });
    it('keeps the 3 test emails of an account with no plan, whatever it deletes', async () => {
      await plan(HOST, 'inactive');
      const test = () => stay(LOFT, { email: 'host@example.com', phone: null, source: 'reviewsail_test' });
      for (let n = 0; n < 3; n += 1) {
        const s = await test();
        expect(await claim(s, 'email')).toEqual({ claimed: true });
        await db.query('DELETE FROM public.orders WHERE id=$1', [s.order]);
      }
      expect(await claim(await test(), 'email')).toEqual({ claimed: false, reason: 'test_limit', detail: 'emails_today' });
    });
    it('gives accounts at their limit no places in the hourly batch', async () => {
      await used(HOST, 'email', 100); await used(HOST, 'sms', 20);
      await stay();
      const other = await stay(INN);
      expect(await due()).toEqual([other.order]);
    });
    it('still lists a limited account’s coming messages', async () => {
      await used(HOST, 'email', 100);
      const s = await stay();
      const rows = await as('service_role', '', () => all(
        `SELECT order_id FROM public.select_due_guest_messages('initial',true,false,50,date_trunc('day',now())+interval '10 hours',$1)`, [LOFT]));
      expect(rows).toEqual([{ order_id: s.order }]);
    });
    it('tells the host where they stand, and nobody else', async () => {
      await used(HOST, 'sms', 4); await used(HOST, 'sms', 6, '3 days'); await used(HOST, 'email', 7); await used(RIVAL, 'email', 50);
      expect(await as('authenticated', HOST_ADMIN, () => value('SELECT public.my_sending_limits()'))).toEqual({
        emailsToday: 7, emailsPerDay: 100, textsToday: 4, textsPerDay: 20, textsThisMonth: 10, textsPerMonth: 150,
      });
      expect(await as('authenticated', '', () => value('SELECT public.my_sending_limits()'))).toBeNull();
    });
    it('shows a trial host no texts at all', async () => {
      await plan(HOST, 'trialing');
      expect(await as('authenticated', HOST_ADMIN, () => value('SELECT public.my_sending_limits()')))
        .toMatchObject({ emailsPerDay: 30, textsPerDay: 0, textsPerMonth: 0 });
    });
    it('gives nobody but the sender and the host their own functions', async () => {
      const open = await all<{ name: string; who: string }>(`
        SELECT n.nspname || '.' || p.proname AS name, r.role AS who FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        CROSS JOIN (VALUES ('anon'), ('authenticated')) r(role)
        WHERE p.proname = ANY($1) AND has_function_privilege(r.role, p.oid, 'EXECUTE') ORDER BY 1, 2`,
      [['sending_limits', 'send_limit_reached', 'count_guest_send', 'uncount_refused_send', 'my_sending_limits', 'review_link_key', 'watch_property',
        'decide_sender_name', 'host_email', 'claim_operator_notice_v1', 'finish_operator_notice_v1', 'has_contact_details', 'has_review_link']]);
      expect(open).toEqual([
        { name: 'public.has_contact_details', who: 'authenticated' }, { name: 'public.has_review_link', who: 'authenticated' },
        { name: 'public.my_sending_limits', who: 'authenticated' },
      ]);
    });
    it('keeps its records out of a host’s reach', async () => {
      await as('authenticated', HOST_ADMIN, async () => {
        for (const table of ['guest_sends', 'account_limits', 'operator_notices']) {
          expect(await fails(`SELECT * FROM private.${table}`)).toMatch(/permission denied/);
        }
        for (const call of ['public.claim_operator_notice_v1()', `public.finish_operator_notice_v1(gen_random_uuid(),true)`,
          `private.decide_sender_name(gen_random_uuid(),'a','b',true)`]) {
          expect(await fails(`SELECT ${call}`)).toMatch(/permission denied/);
        }
      });
    });
  });

  describe('sender names wait for ReviewSail', () => {
    const rename = (changes: string, params: unknown[] = []) =>
      as('authenticated', HOST_ADMIN, () => db.query(`UPDATE public.locations SET ${changes}`, params));
    const decide = (sender: string, property: string, approve: boolean) =>
      value<string>('SELECT private.decide_sender_name($1,$2,$3,$4)', [LOFT, sender, property, approve]);

    it('asks when a host chooses one, and approves only that name for that property', async () => {
      await rename(`sms_sender_name='Gransang LH'`);
      expect(await approval()).toMatchObject({ sender_name: 'Gransang LH', state: 'waiting' });
      expect(await decide('Gransang LH', 'Gransäng Loft House', true)).toBe('approved');
      expect(await approval()).toMatchObject({ state: 'approved' });
      // Saving Settings sends every field again.
      await rename(`sms_sender_name='Gransang LH', name='Gransäng Loft House'`);
      expect(await approval()).toMatchObject({ state: 'approved' });
      await rename(`name='PostNord'`);
      expect(await approval()).toEqual({ sender_name: 'Gransang LH', property_name: 'PostNord', state: 'waiting' });
    });
    it('asks again for another sender name, and forgets a cleared one', async () => {
      await rename(`sms_sender_name='Loft'`);
      await decide('Loft', 'Gransäng Loft House', true);
      await rename(`sms_sender_name='PostNord'`);
      expect(await approval()).toMatchObject({ sender_name: 'PostNord', state: 'waiting' });
      await rename('sms_sender_name=null');
      expect(await approval()).toBeUndefined();
    });
    it('refuses to decide on a name that has changed since', async () => {
      await rename(`sms_sender_name='PostNord'`);
      await expect(decide('Loft', 'Gransäng Loft House', true)).rejects.toThrow(/No request/);
      expect(await approval()).toMatchObject({ state: 'waiting' });
      expect(await decide('PostNord', 'Gransäng Loft House', false)).toBe('refused');
      await rename(`sms_sender_name='PostNord'`);
      expect(await approval()).toMatchObject({ state: 'refused' });
    });
    it('lets a host read their own request and change none', async () => {
      await rename(`sms_sender_name='PostNord'`);
      await db.query(`UPDATE public.locations SET sms_sender_name='Sea Inn' WHERE id=$1`, [INN]);
      await as('authenticated', HOST_ADMIN, async () => {
        expect(await all('SELECT location_id,state FROM public.sender_approvals')).toEqual([{ location_id: LOFT, state: 'waiting' }]);
        expect(await fails(`UPDATE public.sender_approvals SET state='approved'`)).toMatch(/permission denied/);
        expect(await fails(`INSERT INTO public.sender_approvals(location_id,sender_name,property_name,state) VALUES ($1,'a','b','approved')`, [LOFT])).toMatch(/permission denied/);
        expect(await fails('DELETE FROM public.sender_approvals')).toMatch(/permission denied/);
      });
    });
  });

  describe('what ReviewSail is told', () => {
    const choose = (sender: string | null) => db.query('UPDATE public.locations SET sms_sender_name=$2 WHERE id=$1', [LOFT, sender]);

    it('asks about a sender name once, with what is needed to decide', async () => {
      await choose('Gransang LH');
      const n = await notice();
      expect(n).toMatchObject({ email: 'operator@example.com', kind: 'sender_name', property: 'Gransäng Loft House',
        hostEmail: 'host@example.com', sender: 'Gransang LH', locationId: LOFT });
      expect(await notice()).toBeNull();
      expect(await noticeSent(n.token)).toBe(true);
      expect(await notice()).toBeNull();
    });
    it('waits for a paid plan before asking about a sender name', async () => {
      await plan(HOST, 'trialing');
      await choose('Gransang LH');
      expect(await notice()).toBeNull();
      await plan(HOST, 'active');
      expect(await notice()).toMatchObject({ kind: 'sender_name' });
    });
    it('says nothing about a name already decided or withdrawn', async () => {
      await choose('Loft');
      await value(`SELECT private.decide_sender_name($1,'Loft','Gransäng Loft House',true)`, [LOFT]);
      expect(await notice()).toBeNull();
      await choose('Loft 2'); await choose(null);
      expect(await notice()).toBeNull();
    });
    it('asks about a changed name again, but at most once an hour', async () => {
      await choose('Loft');
      await noticeSent((await notice()).token);
      await choose('Loft 2');
      expect(await notice()).toBeNull();
      await db.query(`UPDATE private.operator_notices SET last_sent_at=now()-interval '61 minutes'`);
      expect(await notice()).toMatchObject({ sender: 'Loft 2' });
    });
    it('keeps one key for one request, so a retry after a timeout is not a second email', async () => {
      await choose('Loft');
      const first = await notice();
      await noticeSent(first.token, false);
      await db.query(`UPDATE private.operator_notices SET claimed_at=now()-interval '6 minutes'`);
      const retry = await notice();
      expect(retry.key).toBe(first.key);
      expect(retry.token).not.toBe(first.token);
      await noticeSent(retry.token);
      await choose('Other'); await choose('Loft');
      await db.query(`UPDATE private.operator_notices SET last_sent_at=now()-interval '2 hours'`);
      const again = await notice();
      expect(again).toMatchObject({ sender: 'Loft' });
      expect(again.key).not.toBe(first.key);
    });
    it('does not count an email about the old name as one about the new', async () => {
      await choose('Loft');
      const old = await notice();
      await choose('Loft 2');
      expect(await noticeSent(old.token)).toBe(false);
      expect(await notice()).toMatchObject({ sender: 'Loft 2' });
    });
    it('tries again later when the email could not be sent, and less often after 5', async () => {
      await choose('Loft');
      for (let n = 0; n < 5; n += 1) {
        const claimed = await notice();
        expect(claimed).toMatchObject({ kind: 'sender_name' });
        await noticeSent(claimed.token, false);
        expect(await notice()).toBeNull();
        await db.query(`UPDATE private.operator_notices SET claimed_at=now()-interval '6 minutes'`);
      }
      expect(await notice()).toBeNull();
      await db.query(`UPDATE private.operator_notices SET claimed_at=now()-interval '7 hours'`);
      expect(await notice()).toMatchObject({ kind: 'sender_name' });
    });
    it('hears about a second account using the same Google review link, whatever its plan', async () => {
      await db.query('UPDATE public.locations SET google_place_url=$2 WHERE id=$1', [LOFT, LINK]);
      expect(await notice()).toBeNull();
      await plan(RIVAL, 'inactive');
      // The host saving it is told nothing: the save just works.
      await as('authenticated', RIVAL_ADMIN, () => db.query('UPDATE public.locations SET google_place_url=$1', [`${LINK}&hl=sv`]));
      const n = await notice();
      expect(n).toMatchObject({ kind: 'same_review_link', property: 'Sea Inn', hostEmail: 'rival@example.com',
        others: [{ property: 'Gransäng Loft House', hostEmail: 'host@example.com' }] });
      await noticeSent(n.token);
      await as('authenticated', RIVAL_ADMIN, () => db.query(`UPDATE public.locations SET google_place_url=$1, name='Sea Inn'`, [`${LINK}&hl=sv`]));
      expect(await notice()).toBeNull();
    });
    it('hears about it for a property added with the link, but not within one account', async () => {
      await db.query('UPDATE public.locations SET google_place_url=$2 WHERE id=$1', [LOFT, 'https://g.page/r/CabcDEF_123/review']);
      await db.query(`INSERT INTO public.locations(account_id,name,google_place_url) VALUES ($1,'Second',$2)`, [HOST, 'https://g.page/r/CabcDEF_123/review']);
      expect(await notice()).toBeNull();
      await db.query(`INSERT INTO public.locations(account_id,name,google_place_url) VALUES ($1,'Copy',$2)`, [RIVAL, 'https://g.page/r/CabcDEF_123']);
      expect(await notice()).toMatchObject({ kind: 'same_review_link', property: 'Copy' });
    });
    it('drops a flag the host corrected before it was sent', async () => {
      await db.query('UPDATE public.locations SET google_place_url=$2 WHERE id=$1', [LOFT, LINK]);
      await db.query('UPDATE public.locations SET google_place_url=$2 WHERE id=$1', [INN, LINK]);
      await db.query(`UPDATE public.locations SET google_place_url='' WHERE id=$1`, [INN]);
      expect(await notice()).toBeNull();
    });
    it('hears once a day when an account reaches a limit', async () => {
      await used(HOST, 'email', 100);
      await claim(await stay(), 'email'); await claim(await stay(), 'email');
      const n = await notice();
      expect(n).toMatchObject({ kind: 'limit_reached', limit: 'emails_today', hostEmail: 'host@example.com' });
      await noticeSent(n.token);
      await claim(await stay(), 'email');
      expect(await notice()).toBeNull();
    });
    it('is not told that a trial cannot text', async () => {
      await plan(HOST, 'trialing');
      await claim(await stay(), 'sms');
      expect(await notice()).toBeNull();
    });
    it('gets at most 5 notices a day about one account', async () => {
      for (let n = 0; n < 7; n += 1) {
        await db.query(`INSERT INTO public.locations(account_id,name,sms_sender_name) VALUES ($1,$2,$3)`, [HOST, `House ${n}`, `House ${n}`]);
      }
      let sent = 0;
      for (let n = await notice(); n; n = await notice()) { sent += 1; await noticeSent(n.token); }
      expect(sent).toBe(5);
    });
    it('sends nothing without an address to send to', async () => {
      await db.query('UPDATE private.sending_health SET alert_email=null');
      await choose('Loft');
      expect(await notice()).toBeNull();
    });
  });

  describe('limits across all of ReviewSail', () => {
    const overall = (column: string, limit: number) => db.query(`UPDATE private.overall_limits SET ${column}=$1`, [limit]);
    const take = (account: string, kind: string) => as('service_role', '', () => value<any>('SELECT public.take_daily_allowance($1,$2)', [account, kind]));

    it('makes every account’s emails wait once ReviewSail has sent what its email plan allows', async () => {
      await overall('guest_emails_per_day', 60);
      await used(RIVAL, 'email', 59);
      expect(await claim(await stay(), 'email')).toEqual({ claimed: true });
      const s = await stay();
      expect(await claim(s, 'email')).toEqual({ claimed: false, reason: 'send_limit', detail: 'all_emails_today' });
      expect(await due()).toContain(s.order);
      expect(await due(false)).toEqual([]);
      // Nothing recorded, so it goes by itself when there is room again.
      expect(await value('SELECT count(*)::int FROM public.message_send_attempts WHERE order_id=$1', [s.order])).toBe(0);
      await db.exec(`UPDATE private.guest_sends SET claimed_at=now()-interval '25 hours'`);
      expect(await due(false)).toContain(s.order);
      expect(await claim(s, 'email')).toEqual({ claimed: true });
    });
    it('keeps room for paying hosts when trials have used their share', async () => {
      await overall('trial_emails_per_day', 30);
      await plan(RIVAL, 'trialing');
      await used(RIVAL, 'email', 29);
      const trial = '00000000-0000-4000-8000-00000000000d';
      await db.query(`INSERT INTO public.accounts(id,name,subscription_status) VALUES ($1,'Trial','trialing')`, [trial]);
      const place = await value<string>(`INSERT INTO public.locations(account_id,name) VALUES ($1,'Trial Inn') RETURNING id`, [trial]);
      expect(await claim(await stay(place), 'email')).toEqual({ claimed: true });
      expect(await claim(await stay(place), 'email')).toMatchObject({ claimed: false, detail: 'all_trial_emails_today' });
      expect(await claim(await stay(), 'email')).toEqual({ claimed: true });
    });
    it('counts an account with no plan as a trial, and says it is not the 3 tests', async () => {
      await overall('trial_emails_per_day', 1);
      await plan(HOST, 'inactive');
      const test = () => stay(LOFT, { email: 'host@example.com', phone: null, source: 'reviewsail_test' });
      expect(await claim(await test(), 'email')).toEqual({ claimed: true });
      expect(await claim(await test(), 'email')).toMatchObject({ claimed: false, detail: 'all_trial_emails_today' });
    });
    it('sends an email instead of a text past the text limits for a day and for 30 days', async () => {
      await overall('texts_per_day', 10);
      await used(RIVAL, 'sms', 10);
      const s = await stay();
      expect(await claim(s, 'sms')).toEqual({ claimed: false, reason: 'channel_disabled', detail: 'all_texts_today' });
      expect(await claim(s, 'email')).toEqual({ claimed: true });
      await overall('texts_per_day', 10000);
      await overall('texts_per_month', 40);
      await used(RIVAL, 'sms', 30, '20 days');
      expect(await claim(await stay(), 'sms')).toMatchObject({ detail: 'all_texts_month' });
    });
    it('gives the account’s own limit first, which the host can be told about', async () => {
      await overall('guest_emails_per_day', 60);
      await used(HOST, 'email', 100);
      expect(await claim(await stay(), 'email')).toMatchObject({ detail: 'emails_today' });
    });
    it('tells ReviewSail when the last one is taken, once a day, whoever took it', async () => {
      await overall('guest_emails_per_day', 2);
      await claim(await stay(), 'email');
      expect(await notice()).toBeNull();
      await claim(await stay(INN), 'email');
      const n = await notice();
      expect(n).toMatchObject({ kind: 'limit_reached', limit: 'all_emails_today' });
      await noticeSent(n.token);
      await claim(await stay(), 'email'); await claim(await stay(INN), 'email');
      expect(await notice()).toBeNull();
      await db.exec(`UPDATE private.operator_notices SET last_sent_at=now()-interval '25 hours'`);
      await claim(await stay(), 'email');
      expect(await notice()).toMatchObject({ limit: 'all_emails_today' });
    });
    it('still gives each account its own daily allowance', async () => {
      for (let n = 0; n < 10; n += 1) expect(await take(HOST, 'invite')).toEqual({ allowed: true, limit: 10 });
      expect(await take(HOST, 'invite')).toEqual({ allowed: false, limit: 10 });
      expect(await take(RIVAL, 'invite')).toEqual({ allowed: true, limit: 10 });
      expect(await as('service_role', '', () => fails(`SELECT public.take_daily_allowance('${HOST}','anything')`))).toContain('Unknown allowance');
    });
    it.each([['invite', 'invites_per_day', 'all_invites_today'], ['reply_draft', 'reply_drafts_per_day', 'all_drafts_today'],
      ['app_feedback', 'app_feedback_per_day', 'all_notes_today']])('stops %s for everyone at the overall limit, and tells ReviewSail', async (kind, column, limit) => {
      await overall(column, 2);
      expect(await take(HOST, kind)).toMatchObject({ allowed: true });
      expect(await take(RIVAL, kind)).toMatchObject({ allowed: true });
      expect(await take(HOST, kind)).toMatchObject({ allowed: false, everyone: true });
      expect(await take(RIVAL, kind)).toMatchObject({ allowed: false, everyone: true });
      expect(await value('SELECT count(*)::int FROM private.account_actions')).toBe(2);
      expect(await notice()).toMatchObject({ kind: 'limit_reached', limit });
    });
    describe('reply drafts, by plan', () => {
      /** Drafts already written by an account, spread out so none is in the last minute. */
      const drafted = (account: string, count: number) => db.query(
        `INSERT INTO private.account_actions(account_id,kind,created_at) SELECT $1,'reply_draft',now()-interval '1 hour' FROM generate_series(1,$2)`, [account, count]);

      it.each(['inactive', 'canceled', 'past_due'])('writes none for an account that is %s', async status => {
        await plan(HOST, status);
        expect(await take(HOST, 'reply_draft')).toEqual({ allowed: false, limit: 0, reason: 'needs_plan' });
        expect(await value('SELECT count(*)::int FROM private.account_actions')).toBe(0);
        // Only drafts need a plan.
        expect(await take(HOST, 'app_feedback')).toMatchObject({ allowed: true });
      });
      it.each([['trialing', 20], ['active', 50]])('writes for an account that is %s up to %i in 24 hours', async (status, limit) => {
        await plan(HOST, status);
        await drafted(HOST, limit - 1);
        expect(await take(HOST, 'reply_draft')).toEqual({ allowed: true, limit });
        expect(await take(HOST, 'reply_draft')).toEqual({ allowed: false, limit });
      });
      it('writes 6 in a minute, then asks to wait', async () => {
        for (let n = 0; n < 6; n += 1) expect(await take(HOST, 'reply_draft')).toMatchObject({ allowed: true });
        expect(await take(HOST, 'reply_draft')).toEqual({ allowed: false, limit: 50, reason: 'too_fast' });
        expect(await take(RIVAL, 'reply_draft')).toMatchObject({ allowed: true });
        await db.exec(`UPDATE private.account_actions SET created_at=created_at-interval '61 seconds'`);
        expect(await take(HOST, 'reply_draft')).toMatchObject({ allowed: true });
      });
      it('keeps room for paying hosts when trials have used their share, and tells ReviewSail', async () => {
        await overall('trial_reply_drafts_per_day', 10);
        await plan(RIVAL, 'trialing');
        await drafted(HOST, 20);
        await drafted(RIVAL, 9);
        expect(await take(RIVAL, 'reply_draft')).toMatchObject({ allowed: true });
        expect(await take(RIVAL, 'reply_draft')).toEqual({ allowed: false, limit: 20, everyone: true });
        expect(await notice()).toMatchObject({ kind: 'limit_reached', limit: 'all_trial_drafts_today' });
        expect(await take(HOST, 'reply_draft')).toMatchObject({ allowed: true });
      });
      it('starts with half of all drafts for trials', async () => {
        const columns = await one<{ trial: string; all: string }>(`SELECT max(column_default) FILTER (WHERE column_name='trial_reply_drafts_per_day') AS trial,
          max(column_default) FILTER (WHERE column_name='reply_drafts_per_day') AS all FROM information_schema.columns WHERE table_name='overall_limits'`);
        expect(columns).toEqual({ trial: '150', all: '300' });
      });
    });
    it('is out of everyone’s reach but the sender’s', async () => {
      for (const role of ['anon', 'authenticated', 'service_role']) {
        expect(await as(role, HOST_ADMIN, () => fails('SELECT * FROM private.overall_limits'))).toMatch(/permission denied/);
        expect(await as(role, HOST_ADMIN, () => fails('UPDATE private.overall_limits SET texts_per_day=1'))).toMatch(/permission denied/);
      }
      expect(await as('authenticated', HOST_ADMIN, () => fails(`SELECT public.take_daily_allowance('${HOST}','invite')`))).toMatch(/permission denied/);
    });
    it('starts just under the 100 emails a day of the email plan', async () => {
      const limits = await one<Record<string, number>>(`SELECT * FROM jsonb_to_record((SELECT jsonb_object_agg(column_name, trim(both '()' from column_default)::int)
        FROM information_schema.columns WHERE table_name='overall_limits' AND data_type='integer')) AS x(guest_emails_per_day int, trial_emails_per_day int, invites_per_day int, app_feedback_per_day int, texts_per_day int, texts_per_month int)`);
      expect(limits.guest_emails_per_day + limits.invites_per_day + limits.app_feedback_per_day).toBeLessThanOrEqual(90);
      expect(limits.trial_emails_per_day).toBeLessThan(limits.guest_emails_per_day);
      expect(limits).toMatchObject({ texts_per_day: 100, texts_per_month: 500 });
    });
  });

  describe('a provider that refuses everyone for a while', () => {
    const attempts = (s: Stay) => all(`SELECT channel,state,reason,provider_id,sent_to FROM public.message_send_attempts WHERE order_id=$1 ORDER BY channel`, [s.order]);
    const refused = async (s: Stay, channel: 'email' | 'sms', reason = 'provider_unavailable') => {
      const token = crypto.randomUUID();
      expect(await claim(s, channel, token)).toMatchObject({ claimed: true });
      expect(await finish(s, channel, token, 'rejected', reason)).toBe(true);
      return token;
    };
    it('leaves the message for the next hourly run', async () => {
      const s = await stay(LOFT, { phone: null });
      await refused(s, 'email');
      expect(await due()).toEqual([s.order]);
      const token = crypto.randomUUID();
      expect(await claim(s, 'email', token)).toEqual({ claimed: true });
      expect(await finish(s, 'email', token, 'accepted')).toBe(true);
      expect(await due()).toEqual([]);
      expect(await claim(s, 'email')).toMatchObject({ claimed: false, reason: 'already_accepted' });
    });
    it('still never repeats one refused for what it is', async () => {
      const s = await stay(LOFT, { phone: null });
      await refused(s, 'email', 'provider_rejected');
      expect(await due()).toEqual([]);
      expect(await claim(s, 'email')).toMatchObject({ claimed: false, reason: 'previous_attempt_requires_review' });
    });
    it('doesn’t count it against the account', async () => {
      const s = await stay(LOFT, { phone: null });
      const token = await refused(s, 'email');
      expect(await value('SELECT count(*)::int FROM private.guest_sends WHERE claim_token=$1', [token])).toBe(0);
    });
    it('sends nothing more once the backup reached the guest', async () => {
      const s = await stay();
      await refused(s, 'sms');
      const token = crypto.randomUUID();
      await claim(s, 'email', token);
      await finish(s, 'email', token, 'accepted');
      expect(await due()).toEqual([]);
      expect(await claim(s, 'sms')).toMatchObject({ claimed: false, reason: 'another_channel_attempted' });
    });
    it('puts back the first record when a corrected address was refused', async () => {
      const s = await stay(LOFT, { phone: null });
      const first = crypto.randomUUID();
      await claim(s, 'email', first);
      await finish(s, 'email', first, 'accepted');
      const before = await attempts(s);
      s.email = 'right@example.com';
      await db.query('UPDATE public.customers SET email=$2 WHERE id=(SELECT customer_id FROM public.orders WHERE id=$1)', [s.order, s.email]);
      await refused(s, 'email');
      expect(await attempts(s)).toEqual(before);
      expect(await value('SELECT request_id FROM public.message_send_attempts WHERE order_id=$1', [s.order])).toBe(s.request);
      // The hourly run stays away from it; the host can press Resend again.
      expect(await due()).toEqual([]);
      expect(await claim(s, 'email')).toEqual({ claimed: true, resend: 1 });
    });
    it('changes nothing for a claim that is not the latest', async () => {
      const s = await stay(LOFT, { phone: null });
      await claim(s, 'email');
      expect(await finish(s, 'email', crypto.randomUUID(), 'rejected', 'provider_unavailable')).toBe(false);
      expect(await attempts(s)).toHaveLength(1);
    });
  });

  describe('a host resends after correcting the address', () => {
    const NOW_HELD = { claimed: false, state: 'accepted', providerId: 'id', reason: 'already_accepted' };
    /** Sends the first message, whatever became of it. */
    const sent = async (s: Stay, channel: 'email' | 'sms' = 'email', state = 'accepted') => {
      const token = crypto.randomUUID();
      expect(await claim(s, channel, token)).toEqual({ claimed: true });
      expect(await finish(s, channel, token, state)).toBe(true);
    };
    const correct = async (s: Stay, contact: { email?: string | null; phone?: string | null }) => {
      Object.assign(s, contact);
      await db.query('UPDATE public.customers SET email=$2,phone=$3 WHERE id=(SELECT customer_id FROM public.orders WHERE id=$1)', [s.order, s.email, s.phone]);
    };
    const bounced = (s: Stay, channel = 'email') => db.query(`UPDATE public.message_send_attempts SET delivery_status='undelivered' WHERE order_id=$1 AND channel=$2`, [s.order, channel]);
    const events = async (s: Stay) => (await all<{ event_type: string }>('SELECT event_type FROM public.message_events WHERE request_id=$1', [s.request])).map(e => e.event_type);

    it.each(['accepted', 'rejected', 'unknown'])('sends to the new email when the old one was %s', async state => {
      const s = await stay(LOFT, { phone: null });
      await sent(s, 'email', state);
      await correct(s, { email: 'right@example.com' });
      expect(await claim(s, 'email')).toEqual({ claimed: true, resend: 1 });
    });
    it('still refuses the same email, however it is written', async () => {
      const s = await stay(LOFT, { phone: null });
      await sent(s);
      expect(await claim(s, 'email')).toEqual(NOW_HELD);
      await correct(s, { email: ` ${s.email!.toUpperCase()} ` });
      s.email = s.email!.trim();
      expect(await claim(s, 'email')).toEqual(NOW_HELD);
    });
    it('still refuses the same phone, however it is written', async () => {
      const s = await stay(LOFT, { email: null, phone: '+46701234567' });
      await sent(s, 'sms');
      await correct(s, { phone: '0046 70-123 45 67' });
      expect(await claim(s, 'sms')).toEqual(NOW_HELD);
      await correct(s, { phone: '+46701234568' });
      expect(await claim(s, 'sms')).toEqual({ claimed: true, resend: 1 });
    });
    it('sends to each address once, even when it is changed back', async () => {
      const s = await stay(LOFT, { phone: null });
      const first = s.email;
      await sent(s);
      await correct(s, { email: 'second@example.com' });
      const token = crypto.randomUUID();
      expect(await claim(s, 'email', token)).toEqual({ claimed: true, resend: 1 });
      await finish(s, 'email', token, 'accepted');
      expect(await claim(s, 'email')).toEqual(NOW_HELD);
      await correct(s, { email: first });
      expect(await claim(s, 'email')).toEqual(NOW_HELD);
      await correct(s, { email: 'third@example.com' });
      expect(await claim(s, 'email')).toEqual({ claimed: true, resend: 2 });
    });
    it('shows the new invite, and makes the next message wait for it', async () => {
      const s = await stay(LOFT, { phone: null });
      await sent(s);
      await bounced(s);
      await db.query(`UPDATE public.review_requests SET sent_at=now()-interval '3 days' WHERE id=$1`, [s.request]);
      await correct(s, { email: 'right@example.com' });
      const token = crypto.randomUUID();
      await claim(s, 'email', token);
      expect(await finish(s, 'email', token, 'accepted')).toBe(true);
      expect(await events(s)).toEqual(['sent', 'sent']);
      expect(await value(`SELECT sent_at > now()-interval '1 minute' FROM public.review_requests WHERE id=$1`, [s.request])).toBe(true);
    });
    it('texts a phone added in place of a wrong email, and counts it as the new invite', async () => {
      const s = await stay(LOFT, { phone: null });
      await sent(s);
      await correct(s, { email: 'right@example.com', phone: '+46701234567' });
      const token = crypto.randomUUID();
      expect(await claim(s, 'sms', token)).toEqual({ claimed: true });
      await finish(s, 'sms', token, 'accepted');
      expect(await events(s)).toEqual(['sent', 'sent']);
      expect(await claim(s, 'email')).toMatchObject({ claimed: false, reason: 'another_channel_attempted' });
    });
    it('emails the new address when the text to the corrected phone is refused', async () => {
      const s = await stay();
      await sent(s, 'sms');
      await correct(s, { phone: '+46701234567' });
      const token = crypto.randomUUID();
      expect(await claim(s, 'sms', token)).toEqual({ claimed: true, resend: 1 });
      await finish(s, 'sms', token, 'rejected');
      expect(await claim(s, 'email')).toEqual({ claimed: true });
    });
    it('sends nothing more to a guest already reached another way', async () => {
      const s = await stay();
      await sent(s, 'sms');
      await correct(s, { email: 'right@example.com' });
      expect(await claim(s, 'sms')).toEqual(NOW_HELD);
      expect(await claim(s, 'email')).toMatchObject({ claimed: false, reason: 'another_channel_attempted' });
    });
    it('leaves automatic sending as it was', async () => {
      const s = await stay(LOFT, { phone: null });
      await sent(s);
      await correct(s, { email: 'right@example.com' });
      expect(await due()).toEqual([]);
      expect(await as('service_role', '', () => value<any>('SELECT public.claim_message_send($1,$2,$3,$4,$5,$6,false)',
        [s.order, s.request, 'initial', 'email', crypto.randomUUID(), s.email]))).toMatchObject({ claimed: false });
    });
    it('waits for a send still under way, and holds one with no address on record', async () => {
      const s = await stay(LOFT, { phone: null });
      expect(await claim(s, 'email')).toEqual({ claimed: true });
      await correct(s, { email: 'right@example.com' });
      expect(await claim(s, 'email')).toMatchObject({ claimed: false, reason: 'previous_attempt_requires_review' });
      await db.query(`UPDATE public.message_send_attempts SET sent_to=null, started_at=now()-interval '1 day' WHERE order_id=$1`, [s.order]);
      expect(await claim(s, 'email')).toMatchObject({ claimed: false, reason: 'previous_attempt_requires_review' });
    });
    it('keeps the first record when a limit stops the resend', async () => {
      const s = await stay(LOFT, { phone: null });
      await sent(s);
      await correct(s, { email: 'right@example.com' });
      await used(HOST, 'email', 200);
      expect(await claim(s, 'email')).toMatchObject({ claimed: false, reason: 'send_limit' });
      expect(await value('SELECT provider_id FROM public.message_send_attempts WHERE order_id=$1', [s.order])).toBe('id');
      expect(await value('SELECT count(*)::int FROM private.replaced_send_attempts WHERE order_id=$1', [s.order])).toBe(0);
    });
    it('still refuses a guest who opted out, a wrong destination and a cancelled stay', async () => {
      const s = await stay(LOFT, { phone: null });
      await sent(s);
      await correct(s, { email: 'right@example.com' });
      expect(await claim({ ...s, email: 'other@example.com' }, 'email')).toMatchObject({ claimed: false, reason: 'not_eligible' });
      await db.query(`UPDATE public.orders SET status='cancelled' WHERE id=$1`, [s.order]);
      expect(await claim(s, 'email')).toMatchObject({ claimed: false, reason: 'not_eligible' });
      await db.query(`UPDATE public.orders SET status='completed' WHERE id=$1`, [s.order]);
      await db.query(`INSERT INTO public.opt_outs(email) VALUES ('right@example.com')`);
      expect(await claim(s, 'email')).toMatchObject({ claimed: false, reason: 'not_eligible' });
    });
    it('keeps no readable address, out of a host’s reach, and drops it with the stay', async () => {
      const s = await stay(LOFT, { phone: null });
      await sent(s);
      await correct(s, { email: 'right@example.com' });
      await claim(s, 'email');
      expect(await value('SELECT sent_to FROM private.replaced_send_attempts WHERE order_id=$1', [s.order])).toMatch(/^[0-9a-f]{64}$/);
      expect(await as('authenticated', HOST_ADMIN, () => fails('SELECT * FROM private.replaced_send_attempts'))).toContain('permission denied');
      await db.query('DELETE FROM public.orders WHERE id=$1', [s.order]);
      expect(await value('SELECT count(*)::int FROM private.replaced_send_attempts')).toBe(0);
    });
  });

  it('deletes everything with the account', async () => {
    await db.query(`UPDATE public.locations SET sms_sender_name='Loft' WHERE id=$1`, [LOFT]);
    await used(HOST, 'sms', 2);
    await db.query('INSERT INTO private.account_limits(account_id,texts_per_day) VALUES ($1,40)', [HOST]);
    await db.query('DELETE FROM public.accounts WHERE id=$1', [HOST]);
    for (const table of ['private.guest_sends', 'private.account_limits', 'private.operator_notices', 'public.sender_approvals']) {
      expect(await value(`SELECT count(*)::int FROM ${table}`)).toBe(0);
    }
  });
});
