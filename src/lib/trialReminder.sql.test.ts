// @vitest-environment node
//
// Runs the real reminder migration in PGlite: who is emailed before their free
// trial ends, when, and how often.
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TRIAL_REMINDER_DAYS } from './billingView';

const folder = new URL('../../supabase/migrations/', import.meta.url);
const migration = (ending: string) => readFileSync(new URL(readdirSync(folder).find(name => name.endsWith(ending))!, folder), 'utf8');

const HOST = '00000000-0000-4000-8000-00000000000a';
const OWNER = '00000000-0000-4000-8000-0000000000a1';
const PARTNER = '00000000-0000-4000-8000-0000000000a2';
const CLEANER = '00000000-0000-4000-8000-0000000000a3';
const PLACE = '00000000-0000-4000-8000-0000000000c1';

type Claim = { token: string; key: string; email: string; endsOn: string; property?: string; photo?: string } | null;
let db: PGlite;
const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];
const claim = async () => (await one<{ v: Claim }>('SELECT public.claim_trial_reminder_v1() AS v')).v;
const finish = async (token: string, sent: boolean) =>
  (await one<{ v: boolean }>('SELECT public.finish_trial_reminder_v1($1, $2) AS v', [token, sent])).v;
const set = (sql: string) => db.query(`UPDATE public.accounts SET ${sql} WHERE id = $1`, [HOST]);
const later = (interval: string) => db.exec(`UPDATE private.trial_reminders SET claimed_at = claimed_at - interval '${interval}'`);
const person = async (id: string, role: string, email: string, confirmed = true) => {
  await db.query(`INSERT INTO auth.users VALUES ($1, $2, CASE WHEN $3 THEN now() END)`, [id, email, confirmed]);
  await db.query(`INSERT INTO public.users VALUES ($1, $2, $3, $4)`, [id, HOST, role, email]);
};

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA private;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
    CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz);
    CREATE TABLE public.accounts (id uuid PRIMARY KEY, subscription_status text, stripe_subscription_id text,
      cancel_at_period_end boolean NOT NULL DEFAULT false, trial_ends_at timestamptz);
    CREATE TABLE public.users (id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
      account_id uuid REFERENCES public.accounts(id) ON DELETE CASCADE, role text, email text, created_at timestamptz DEFAULT now());
    CREATE TABLE public.locations (id uuid PRIMARY KEY, account_id uuid REFERENCES public.accounts(id) ON DELETE CASCADE,
      name text, timezone text, photo_path text, created_at timestamptz DEFAULT now());
    CREATE TABLE public.account_deletions (account_id uuid, state text);
    CREATE TABLE private.known_timezones (name text PRIMARY KEY);
    INSERT INTO private.known_timezones VALUES ('UTC'), ('Europe/Stockholm'), ('Pacific/Auckland');
  `);
  await db.exec(migration('_trial_reminder_email.sql'));
  await db.exec(migration('_trial_reminder_photo.sql'));
}, 60_000);
afterAll(() => db.close());
beforeEach(async () => {
  await db.exec('TRUNCATE private.trial_reminders, public.account_deletions, public.locations, public.users, public.accounts, auth.users CASCADE');
  await db.query(`INSERT INTO public.accounts (id, subscription_status, trial_ends_at) VALUES ($1, 'trialing', now() + interval '2 days 23 hours')`, [HOST]);
  await db.query(`INSERT INTO public.locations (id, account_id, name, timezone) VALUES ($1, $2, 'Lakeside Cottage', 'Europe/Stockholm')`, [PLACE, HOST]);
  await person(OWNER, 'admin', 'owner@example.com');
});

describe('the picture', () => {
  const photo = (id: string, path: string | null) => db.query('UPDATE public.locations SET photo_path = $2 WHERE id = $1', [id, path]);
  const SECOND = '00000000-0000-4000-8000-0000000000c2';
  const THIRD = '00000000-0000-4000-8000-0000000000c3';
  const place = (id: string, days: number) => db.query(
    `INSERT INTO public.locations (id, account_id, name, timezone, created_at) VALUES ($1, $2, 'Another', 'UTC', now() + make_interval(days => $3))`, [id, HOST, days]);

  it('is the one saved for the property', async () => {
    await photo(PLACE, `${PLACE}/a.jpg`);
    expect(await claim()).toMatchObject({ photo: `${PLACE}/a.jpg`, property: 'Lakeside Cottage' });
  });
  it('is left out when none is saved', async () => {
    expect(await claim()).not.toHaveProperty('photo');
  });
  it('is the oldest property’s that has one, when there are several', async () => {
    await place(THIRD, 2);
    await place(SECOND, 1);
    await photo(THIRD, `${THIRD}/c.jpg`);
    await photo(SECOND, `${SECOND}/b.jpg`);
    const due = await claim();
    expect(due).toMatchObject({ photo: `${SECOND}/b.jpg` });
    expect(due).not.toHaveProperty('property');
  });
  it('is never another host’s', async () => {
    const OTHER = '00000000-0000-4000-8000-00000000000b';
    await db.query('INSERT INTO public.accounts (id) VALUES ($1)', [OTHER]);
    await db.query(`INSERT INTO public.locations (id, account_id, photo_path) VALUES ($1, $2, $3)`, [SECOND, OTHER, `${SECOND}/b.jpg`]);
    expect(await claim()).not.toHaveProperty('photo');
  });
});

describe('who is reminded', () => {
  it('reminds the host in the trial’s last days, with the property and the day it ends', async () => {
    await set(`trial_ends_at = date_trunc('day', now() + interval '2 days') + interval '23 hours 30 minutes'`);
    const { day } = await one<{ day: string }>(`SELECT to_char(trial_ends_at AT TIME ZONE 'Europe/Stockholm', 'YYYY-MM-DD') AS day FROM public.accounts`);
    expect(await claim()).toMatchObject({ email: 'owner@example.com', property: 'Lakeside Cottage', endsOn: day });
  });
  it('starts on the same day count as the reminder in the app', async () => {
    await set(`trial_ends_at = now() + interval '${TRIAL_REMINDER_DAYS} days 1 minute'`);
    expect(await claim()).toBeNull();
    await set(`trial_ends_at = now() + interval '${TRIAL_REMINDER_DAYS} days' - interval '1 minute'`);
    expect(await claim()).not.toBeNull();
  });
  it.each([
    ['whose card is saved', `stripe_subscription_id = 'sub_1'`],
    ['who pays', `subscription_status = 'active'`],
    ['whose trial has ended', `subscription_status = 'canceled', trial_ends_at = now() - interval '1 hour'`],
    ['whose trial ended a moment ago', `trial_ends_at = now() - interval '1 minute'`],
    ['who never had a trial', `subscription_status = 'inactive', trial_ends_at = null`],
    ['who cancelled', `cancel_at_period_end = true`],
  ])('leaves a host alone %s', async (_, sql) => {
    await set(sql);
    expect(await claim()).toBeNull();
  });
  it('leaves a host alone who is deleting the account, but not one who kept it', async () => {
    await db.query(`INSERT INTO public.account_deletions VALUES ($1, 'scheduled')`, [HOST]);
    expect(await claim()).toBeNull();
    await db.exec(`UPDATE public.account_deletions SET state = 'canceled'`);
    expect(await claim()).not.toBeNull();
  });
  it('reminds every administrator once, and never staff or an unconfirmed address', async () => {
    await person(PARTNER, 'admin', 'partner@example.com');
    await person(CLEANER, 'staff', 'cleaner@example.com');
    await person('00000000-0000-4000-8000-0000000000a4', 'admin', 'typo@example.com', false);
    const sent = [];
    for (let next = await claim(); next; next = await claim()) {
      sent.push(next.email);
      expect(await finish(next.token, true)).toBe(true);
    }
    expect(sent.sort()).toEqual(['owner@example.com', 'partner@example.com']);
  });
  it('names no property when there are several, and copes with an unknown time zone', async () => {
    await db.query(`INSERT INTO public.locations (id, account_id, name) VALUES (gen_random_uuid(), $1, 'Second')`, [HOST]);
    await db.exec(`UPDATE public.locations SET timezone = 'Mars/Base'`);
    const next = await claim();
    expect(next).toMatchObject({ email: 'owner@example.com', endsOn: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) });
    expect(next).not.toHaveProperty('property');
  });
});

describe('how often', () => {
  it('sends it once', async () => {
    const first = await claim();
    expect(await finish(first!.token, true)).toBe(true);
    await later('3 days');
    expect(await claim()).toBeNull();
  });
  it('doesn’t hand out the same email twice while one is being sent', async () => {
    expect(await claim()).not.toBeNull();
    expect(await claim()).toBeNull();
  });
  it('tries a failed one again after five minutes, as the same email', async () => {
    const first = await claim();
    await finish(first!.token, false);
    expect(await claim()).toBeNull();
    await later('6 minutes');
    const again = await claim();
    expect(again!.key).toBe(first!.key);
    expect(again!.token).not.toBe(first!.token);
  });
  it('gives up after eight tries, within a day', async () => {
    let tries = 0;
    for (let next = await claim(); next; next = await claim()) {
      tries++;
      await finish(next.token, false);
      await later(tries < 5 ? '6 minutes' : '7 hours');
    }
    expect(tries).toBe(8);
  });
  it('ignores an answer that belongs to no send', async () => {
    expect(await finish('00000000-0000-4000-8000-0000000000ff', true)).toBe(false);
  });
});

it('is only for the server', async () => {
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`SET ROLE ${role}`);
    try {
      await expect(claim()).rejects.toThrow(/permission denied/);
      await expect(finish(OWNER, true)).rejects.toThrow(/permission denied/);
    } finally { await db.exec('RESET ROLE'); }
  }
  await db.exec('SET ROLE service_role');
  try { expect(await claim()).not.toBeNull(); } finally { await db.exec('RESET ROLE'); }
});
