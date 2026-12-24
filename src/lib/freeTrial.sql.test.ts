// @vitest-environment node
//
// Runs the real free-trial migration in PGlite, on top of the real checkout and
// account-deletion functions it changes. auth.uid() reads a setting this test sets.
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const folder = new URL('../../supabase/migrations/', import.meta.url);
const read = (name: string) => readFileSync(new URL(name, folder), 'utf8');
const migration = () => read(readdirSync(folder).find(name => name.endsWith('_free_trial_starts_with_setup.sql'))!);

const SCHEMA = `
  CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
  CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA cron;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
  CREATE TABLE cron.job (jobname text PRIMARY KEY, schedule text, command text);
  CREATE FUNCTION cron.schedule(p_name text, p_schedule text, p_command text) RETURNS bigint
    LANGUAGE sql AS $$ INSERT INTO cron.job VALUES (p_name, p_schedule, p_command)
      ON CONFLICT (jobname) DO UPDATE SET schedule = excluded.schedule, command = excluded.command; SELECT 1::bigint $$;
  CREATE TABLE public.accounts (
    id uuid PRIMARY KEY, name text NOT NULL, subscription_status text DEFAULT 'inactive',
    stripe_customer_id text, stripe_subscription_id text, plan_name text,
    current_period_end timestamptz, cancel_at_period_end boolean NOT NULL DEFAULT false
  );
  CREATE TABLE public.users (id uuid PRIMARY KEY, account_id uuid REFERENCES public.accounts(id), role text, email text);
  CREATE TABLE public.locations (
    id uuid PRIMARY KEY, account_id uuid REFERENCES public.accounts(id) ON DELETE CASCADE,
    name text, onboarding_complete boolean DEFAULT false, booking_sites text[]
  );
  CREATE TABLE public.account_deletions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), account_id uuid NOT NULL, requested_by uuid,
    scheduled_for timestamptz NOT NULL, state text NOT NULL DEFAULT 'scheduled', billing_checked_at timestamptz
  );
`;
const HOST = '00000000-0000-4000-8000-00000000000a';
const PAYING = '00000000-0000-4000-8000-00000000000b';
const OWNER = '00000000-0000-4000-8000-0000000000a1';
const CLEANER = '00000000-0000-4000-8000-0000000000a2';
const PAYER = '00000000-0000-4000-8000-0000000000b1';
const PLACE = '00000000-0000-4000-8000-0000000000c1';
const SECOND = '00000000-0000-4000-8000-0000000000c2';
const PAID_PLACE = '00000000-0000-4000-8000-0000000000c3';

type Account = { subscription_status: string; trial_ends_at: Date | null; current_period_end: Date | null; plan_name: string | null };
let db: PGlite;
const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];
const account = (id = HOST) => one<Account>('SELECT subscription_status, trial_ends_at, current_period_end, plan_name FROM public.accounts WHERE id = $1', [id]);
const set = (sql: string, id = HOST) => db.query(`UPDATE public.accounts SET ${sql} WHERE id = $1`, [id]);
const finishSetup = (id = PLACE) => db.query('UPDATE public.locations SET onboarding_complete = true WHERE id = $1', [id]);
const sites = (value: string[] | null, id = PLACE) => db.query('UPDATE public.locations SET booking_sites = $2 WHERE id = $1', [id, value]);
const endTrials = async () => (await one<{ n: number }>('SELECT private.end_free_trials() AS n')).n;
const as = async <T>(uid: string, sql: string) => {
  await db.query(`SELECT set_config('test.uid', $1, false)`, [uid]);
  await db.exec('SET ROLE authenticated');
  try { return await one<T>(sql); } finally { await db.exec('RESET ROLE'); }
};
const startTrial = async (uid = OWNER) => (await as<{ v: boolean }>(uid, 'SELECT public.start_free_trial() AS v')).v;
const prepare = async (id = HOST, actor = OWNER, over: string | null = null) => (await one<{ v: any }>(
  `SELECT public.prepare_billing_checkout($1, $2, 'owner@example.com', 'https://app.invalid', $3) AS v`, [id, actor, over])).v;
const daysFromNow = (when: Date | null) => (when!.getTime() - Date.now()) / 86_400_000;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SCHEMA);
  await db.exec(read('20260914020911_guard_checkout_and_account_removal.sql'));
  // The two functions of the deletion migration that this one replaces.
  const deletion = read('20261212134957_account_deletion_and_leaving.sql');
  for (const name of ['schedule_account_deletion', 'guard_account_billing_removal']) {
    const start = deletion.indexOf(`create or replace function public.${name}(`);
    await db.exec(deletion.slice(start, deletion.indexOf('$$;', start) + 3));
  }
  await db.exec(migration());
  await db.exec(read(readdirSync(folder).find(name => name.endsWith('_restart_unanswered_checkout.sql'))!));
}, 60_000);
afterAll(() => db.close());
beforeEach(async () => {
  await db.exec('TRUNCATE public.account_deletions, public.billing_checkout_attempts, public.locations, public.users, public.accounts CASCADE');
  await db.query(`INSERT INTO public.accounts (id, name, subscription_status) VALUES ($1, 'Host', 'inactive'), ($2, 'Paying', 'active')`, [HOST, PAYING]);
  await db.query(`INSERT INTO public.users VALUES ($1, $4, 'admin', 'owner@example.com'), ($2, $4, 'staff', 'cleaner@example.com'), ($3, $5, 'admin', 'payer@example.com')`,
    [OWNER, CLEANER, PAYER, HOST, PAYING]);
  await db.query(`INSERT INTO public.locations (id, account_id, name) VALUES ($1, $4, 'Loft'), ($2, $4, 'Cabin'), ($3, $5, 'Paid')`, [PLACE, SECOND, PAID_PLACE, HOST, PAYING]);
});

describe('finishing setup', () => {
  it('starts a 14-day free trial', async () => {
    await finishSetup();
    const now = await account();
    expect(now).toMatchObject({ subscription_status: 'trialing', plan_name: null });
    expect(daysFromNow(now.trial_ends_at)).toBeCloseTo(14, 1);
    expect(now.current_period_end).toEqual(now.trial_ends_at);
  });
  it('starts nothing while setup is only being filled in', async () => {
    await sites(['booking_com']);
    expect(await account()).toMatchObject({ subscription_status: 'inactive', trial_ends_at: null });
  });
  it('starts it only once: a second property doesn’t move the end', async () => {
    await finishSetup();
    await set(`trial_ends_at = now() + interval '3 days', current_period_end = now() + interval '3 days'`);
    await finishSetup(SECOND);
    expect(daysFromNow((await account()).current_period_end)).toBeCloseTo(3, 1);
  });
  it.each(['active', 'past_due', 'canceled', 'trialing'])('leaves an account that is %s alone', async status => {
    await set(`subscription_status = '${status}'`, PAYING);
    await finishSetup(PAID_PLACE);
    expect(await account(PAYING)).toMatchObject({ subscription_status: status, trial_ends_at: null });
  });
  it('waits when every guest books on Airbnb, and starts once another site is added', async () => {
    await sites(['airbnb']);
    await finishSetup();
    expect((await account()).subscription_status).toBe('inactive');
    await sites(['booking_com', 'airbnb']);
    expect((await account()).subscription_status).toBe('trialing');
  });
  it('isn’t started by later changes to a property that was already set up', async () => {
    await finishSetup();
    await set(`subscription_status = 'inactive', trial_ends_at = null`);
    await db.query(`UPDATE public.locations SET name = 'New name', onboarding_complete = true, booking_sites = '{direct}' WHERE id = $1`, [PLACE]);
    expect((await account()).subscription_status).toBe('inactive');
  });
  it('starts nothing for an account that is being deleted', async () => {
    await db.query(`INSERT INTO public.account_deletions (account_id, scheduled_for) VALUES ($1, now())`, [HOST]);
    await finishSetup();
    expect((await account()).subscription_status).toBe('inactive');
  });
});

describe('start_free_trial, for an account set up before trials were automatic', () => {
  beforeEach(async () => {
    await finishSetup();
    await set(`subscription_status = 'inactive', trial_ends_at = null, current_period_end = null`);
  });
  it('starts the trial, and says so again if pressed twice', async () => {
    expect(await startTrial()).toBe(true);
    const { trial_ends_at } = await account();
    expect(daysFromNow(trial_ends_at)).toBeCloseTo(14, 1);
    expect(await startTrial()).toBe(true);
    expect((await account()).trial_ends_at).toEqual(trial_ends_at);
  });
  it('never gives a second one', async () => {
    await startTrial();
    await set(`trial_ends_at = now() - interval '1 minute'`);
    await endTrials();
    expect(await startTrial()).toBe(false);
    expect((await account()).subscription_status).toBe('canceled');
  });
  it('refuses staff, visitors and a host still setting up', async () => {
    await expect(startTrial(CLEANER)).rejects.toThrow('not_admin');
    await expect(startTrial('')).rejects.toThrow('not_admin');
    await db.exec('UPDATE public.locations SET onboarding_complete = false');
    await expect(startTrial()).rejects.toThrow('setup_unfinished');
    expect((await account()).subscription_status).toBe('inactive');
  });
  it('is the only way in: browsers can’t call the parts it is made of', async () => {
    await expect(as(OWNER, `SELECT private.begin_free_trial('${HOST}')`)).rejects.toThrow('permission denied');
    await expect(as(OWNER, 'SELECT private.end_free_trials()')).rejects.toThrow('permission denied');
    const open = await one<{ v: boolean }>(`SELECT has_function_privilege('anon', 'public.start_free_trial()', 'execute') AS v`);
    expect(open.v).toBe(false);
  });
});

describe('the end of the trial', () => {
  it('stops an account that never added a card, and keeps its date', async () => {
    await finishSetup();
    expect(await endTrials()).toBe(0);
    await set(`trial_ends_at = now() - interval '1 minute', current_period_end = now() - interval '1 minute'`);
    expect(await endTrials()).toBe(1);
    const now = await account();
    expect(now.subscription_status).toBe('canceled');
    expect(now.current_period_end).not.toBeNull();
    expect(await endTrials()).toBe(0);
  });
  it('leaves an account with a card to Stripe', async () => {
    await finishSetup();
    await set(`trial_ends_at = now() - interval '1 minute', stripe_customer_id = 'cus_1', stripe_subscription_id = 'sub_1'`);
    expect(await endTrials()).toBe(0);
    expect((await account()).subscription_status).toBe('trialing');
  });
  it('is checked every half hour, a minute before guest messages go out', async () => {
    expect(await one(`SELECT schedule, command FROM cron.job WHERE jobname = 'end-free-trials'`))
      .toEqual({ schedule: '6,36 * * * *', command: 'select private.end_free_trials()' });
  });
});

describe('adding a card', () => {
  it('tells checkout how much of the trial is left, rounded up to whole days', async () => {
    await finishSetup();
    expect(await prepare()).toMatchObject({ trial_used: true, trial_days: 14 });
    await set(`trial_ends_at = now() + interval '61 hours'`);
    expect(await prepare()).toMatchObject({ trial_used: true, trial_days: 3 });
  });
  it('answers the same for the same attempt, whenever it is asked', async () => {
    await finishSetup();
    const first = await prepare();
    await db.query(`UPDATE public.billing_checkout_attempts SET created_at = created_at - interval '10 hours'`);
    await set(`trial_ends_at = trial_ends_at - interval '10 hours'`);
    expect((await prepare()).trial_days).toBe(first.trial_days);
  });
  it('gives nothing free once the trial has ended', async () => {
    await finishSetup();
    await set(`trial_ends_at = now() - interval '1 minute'`);
    await endTrials();
    expect(await prepare()).toMatchObject({ trial_used: true, trial_days: 0 });
  });
  it('says when an account never had the trial', async () => {
    expect(await prepare()).toMatchObject({ trial_used: false, trial_days: 0 });
  });
  it('starts an attempt Stripe never answered over, but only an old one, and only when asked', async () => {
    await finishSetup();
    const first = await prepare();
    expect((await prepare(HOST, OWNER, first.operation_id)).operation_id).toBe(first.operation_id);
    await db.exec(`UPDATE public.billing_checkout_attempts SET created_at = now() - interval '21 hours'`);
    expect((await prepare()).operation_id).toBe(first.operation_id);
    const next = await prepare(HOST, OWNER, first.operation_id);
    expect(next.operation_id).not.toBe(first.operation_id);
    expect(Date.now() - Date.parse(next.created_at)).toBeLessThan(60_000);
    // A second press at the same moment names the old one: it changes nothing.
    expect((await prepare(HOST, OWNER, first.operation_id)).operation_id).toBe(next.operation_id);
  });
  it('still refuses a second plan', async () => {
    expect(await prepare(PAYING, PAYER)).toEqual({ blocked: true });
  });
});

describe('leaving during or after the trial', () => {
  const schedule = () => one<{ v: { already: boolean } }>('SELECT public.schedule_account_deletion($1, $2) AS v', [HOST, OWNER]);
  const removeAccount = async () => {
    await db.query('DELETE FROM public.users WHERE account_id = $1', [HOST]);
    return db.query('DELETE FROM public.accounts WHERE id = $1', [HOST]);
  };
  it('lets a host on the free trial delete the account: nothing bills', async () => {
    await finishSetup();
    expect((await schedule()).v.already).toBe(false);
  });
  it('still asks a host with a card to cancel first', async () => {
    await finishSetup();
    await set(`stripe_subscription_id = 'sub_1'`);
    await expect(schedule()).rejects.toThrow('plan_active');
  });
  it('always ends the trial before the deletion is due', async () => {
    await finishSetup();
    await schedule();
    const { v } = (await one<{ v: boolean }>(`SELECT a.trial_ends_at <= d.scheduled_for AS v FROM public.accounts a JOIN public.account_deletions d ON d.account_id = a.id`));
    expect(v).toBe(true);
  });
  it('lets someone whose trial ended join another team, which removes their own empty account', async () => {
    await finishSetup();
    await set(`subscription_status = 'canceled'`);
    await removeAccount();
    expect(await account()).toBeUndefined();
  });
  it('keeps an account that has paid', async () => {
    await set(`subscription_status = 'canceled', stripe_customer_id = 'cus_1'`);
    await expect(removeAccount()).rejects.toThrow('billing history');
  });
});
