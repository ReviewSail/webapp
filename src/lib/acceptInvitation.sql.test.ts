// @vitest-environment node
//
// Runs the real accept_invitation() migration in PGlite (Postgres compiled to
// WebAssembly) against a minimal copy of the tables it touches. Only the
// columns the function reads are here; auth.uid() and auth.jwt() read
// settings this test sets, standing in for the signed-in user's token.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const MIGRATION = resolve(__dirname, '../../supabase/migrations/20261211182941_team_invites_need_plan.sql');

const SCHEMA = `
  CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
  CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE
    AS $$ SELECT jsonb_build_object('email', nullif(current_setting('test.email', true), '')) $$;

  CREATE TABLE public.accounts (
    id uuid PRIMARY KEY,
    subscription_status text NOT NULL DEFAULT 'inactive'
  );
  CREATE TABLE public.users (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES public.accounts(id),
    role text NOT NULL,
    email text
  );
  CREATE TABLE public.locations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE
  );
  CREATE TABLE public.customers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE
  );
  CREATE TABLE public.orders (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE
  );
  CREATE TABLE public.invitations (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id  uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
    email       text NOT NULL,
    role        text NOT NULL DEFAULT 'staff',
    token       text NOT NULL UNIQUE,
    status      text NOT NULL DEFAULT 'pending',
    expires_at  timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
    accepted_at timestamptz
  );
`;

const TEAM = '00000000-0000-4000-8000-00000000000a';
const OWNER = '00000000-0000-4000-8000-0000000000a1';
// What signup gives every invitee: an empty account of their own.
const THROWAWAY = '00000000-0000-4000-8000-00000000000b';
const CLEANER = '00000000-0000-4000-8000-0000000000b1';

let db: PGlite;

const as = async (uid: string, email: string) => {
  await db.query(`SELECT set_config('test.uid', $1, false), set_config('test.email', $2, false)`, [uid, email]);
};
const accept = (token = 'tok') => db.query<{ result: { account_id: string; role: string } }>(
  'SELECT public.accept_invitation($1) AS result', [token],
);
const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SCHEMA);
  await db.exec(readFileSync(MIGRATION, 'utf8'));
}, 60_000);

afterAll(async () => {
  await db?.close();
});

const setUp = async (teamStatus: string) => {
  await db.exec('TRUNCATE public.invitations, public.orders, public.customers, public.locations, public.users, public.accounts CASCADE');
  await db.query('INSERT INTO public.accounts (id, subscription_status) VALUES ($1, $2), ($3, $4)', [TEAM, teamStatus, THROWAWAY, 'inactive']);
  await db.query(`INSERT INTO public.users (id, account_id, role, email) VALUES ($1, $2, 'admin', 'owner@example.com'), ($3, $4, 'admin', 'cleaner@example.com')`, [OWNER, TEAM, CLEANER, THROWAWAY]);
  await db.query('INSERT INTO public.locations (account_id) VALUES ($1), ($2)', [TEAM, THROWAWAY]);
  await db.query(`INSERT INTO public.invitations (account_id, email, role, token) VALUES ($1, 'cleaner@example.com', 'staff', 'tok')`, [TEAM]);
  await as(CLEANER, 'cleaner@example.com');
};

describe('joining a team needs the inviting account on a plan or free trial', () => {
  beforeEach(async () => {
    await setUp('trialing');
  });

  it.each(['trialing', 'active'])('lets the invitee join while the team is %s', async (status) => {
    await setUp(status);
    const { rows } = await accept();
    expect(rows[0].result).toEqual({ account_id: TEAM, role: 'staff' });
    expect(await one('SELECT account_id, role FROM public.users WHERE id = $1', [CLEANER]))
      .toEqual({ account_id: TEAM, role: 'staff' });
    expect(await one('SELECT status FROM public.invitations WHERE token = $1', ['tok'])).toEqual({ status: 'accepted' });
    // The empty account signup gave them is cleaned up, as before.
    expect(await one('SELECT count(*)::int AS n FROM public.accounts WHERE id = $1', [THROWAWAY])).toEqual({ n: 0 });
  });

  it.each(['inactive', 'past_due', 'canceled'])('refuses while the team is %s, and changes nothing', async (status) => {
    await setUp(status);
    await expect(accept()).rejects.toThrow('invite_plan_inactive');
    expect(await one('SELECT account_id, role FROM public.users WHERE id = $1', [CLEANER]))
      .toEqual({ account_id: THROWAWAY, role: 'admin' });
    expect(await one('SELECT count(*)::int AS n FROM public.accounts WHERE id = $1', [THROWAWAY])).toEqual({ n: 1 });
    expect(await one('SELECT status FROM public.invitations WHERE token = $1', ['tok'])).toEqual({ status: 'pending' });
  });

  it('accepts the same link once the plan is back', async () => {
    await setUp('canceled');
    await expect(accept()).rejects.toThrow('invite_plan_inactive');
    await db.query(`UPDATE public.accounts SET subscription_status = 'active' WHERE id = $1`, [TEAM]);
    const { rows } = await accept();
    expect(rows[0].result).toEqual({ account_id: TEAM, role: 'staff' });
  });

  it('keeps refusing links meant for someone else, and unknown links, first', async () => {
    await setUp('canceled');
    await as(CLEANER, 'someone-else@example.com');
    await expect(accept()).rejects.toThrow('invite_email_mismatch');
    await expect(accept('not-a-token')).rejects.toThrow('invite_invalid');
  });

  it('still refuses to swallow an account that has guests of its own', async () => {
    await db.query('INSERT INTO public.customers (account_id) VALUES ($1)', [THROWAWAY]);
    await expect(accept()).rejects.toThrow('invite_account_has_data');
  });

  it('stays callable by signed-in users only', async () => {
    const acl = await one<{ acl: string }>(
      `SELECT proacl::text AS acl FROM pg_proc WHERE proname = 'accept_invitation'`,
    );
    expect(acl.acl).toContain('authenticated=X');
    expect(acl.acl).not.toMatch(/(^|[{,])=X/); // PUBLIC
    expect(acl.acl).not.toContain('anon=X');
  });
});
