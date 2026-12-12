// @vitest-environment node
//
// Runs the real set_my_name() / set_business_name() migration in PGlite
// against a minimal copy of the tables they touch. auth.uid() reads a setting
// this test sets, standing in for the signed-in user's token.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const MIGRATION = resolve(__dirname, '../../supabase/migrations/20261212031447_account_and_member_names.sql');

const SCHEMA = `
  CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;

  CREATE TABLE public.accounts (
    id uuid PRIMARY KEY,
    name text NOT NULL,
    subscription_status text NOT NULL DEFAULT 'inactive',
    billing_revision bigint NOT NULL DEFAULT 0
  );
  CREATE TABLE public.users (
    id uuid PRIMARY KEY,
    account_id uuid REFERENCES public.accounts(id),
    role text,
    email text,
    full_name text
  );
`;

const TEAM = '00000000-0000-4000-8000-00000000000a';
const OTHER = '00000000-0000-4000-8000-00000000000b';
const OWNER = '00000000-0000-4000-8000-0000000000a1';
const CLEANER = '00000000-0000-4000-8000-0000000000a2';
const STRANGER = '00000000-0000-4000-8000-0000000000b1';

let db: PGlite;

const as = (uid: string) => db.query(`SELECT set_config('test.uid', $1, false)`, [uid]);
const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];
const setMyName = (name: string | null) => one<{ v: string | null }>('SELECT public.set_my_name($1) AS v', [name]);
const setBusinessName = (name: string | null) => one<{ v: string }>('SELECT public.set_business_name($1) AS v', [name]);
const nameOf = async (id: string) => (await one<{ n: string | null }>('SELECT full_name AS n FROM public.users WHERE id = $1', [id])).n;
const accountName = async (id: string) => (await one<{ n: string }>('SELECT name AS n FROM public.accounts WHERE id = $1', [id])).n;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SCHEMA);
  await db.exec(readFileSync(MIGRATION, 'utf8'));
}, 60_000);

afterAll(async () => {
  await db?.close();
});

beforeEach(async () => {
  await db.exec('TRUNCATE public.users, public.accounts CASCADE');
  // What signup leaves behind: placeholder names everywhere.
  await db.query(`INSERT INTO public.accounts (id, name) VALUES ($1, 'My Account'), ($2, 'My Account')`, [TEAM, OTHER]);
  await db.query(
    `INSERT INTO public.users (id, account_id, role, email, full_name) VALUES
       ($1, $4, 'admin', 'owner@example.com', 'New Member'),
       ($2, $4, 'staff', 'cleaner@example.com', 'New Member'),
       ($3, $5, 'admin', 'stranger@example.com', 'New Member')`,
    [OWNER, CLEANER, STRANGER, TEAM, OTHER],
  );
  await as(OWNER);
});

describe('set_my_name', () => {
  it('saves the caller’s own name, trimmed, and changes no one else', async () => {
    expect(await setMyName('  Anna   Berg ')).toEqual({ v: 'Anna Berg' });
    expect(await nameOf(OWNER)).toBe('Anna Berg');
    expect(await nameOf(CLEANER)).toBe('New Member');
    expect(await nameOf(STRANGER)).toBe('New Member');
  });

  it('lets staff name themselves', async () => {
    await as(CLEANER);
    expect(await setMyName('Sam Lind')).toEqual({ v: 'Sam Lind' });
    expect(await nameOf(CLEANER)).toBe('Sam Lind');
  });

  it('clears the name when given nothing', async () => {
    expect(await setMyName('   ')).toEqual({ v: null });
    expect(await nameOf(OWNER)).toBeNull();
    expect(await setMyName(null)).toEqual({ v: null });
  });

  it('turns line breaks and tabs into single spaces', async () => {
    expect(await setMyName('Anna\n\tBerg')).toEqual({ v: 'Anna Berg' });
  });

  it('refuses a name over 80 characters and keeps the old one', async () => {
    await expect(setMyName('a'.repeat(81))).rejects.toThrow('name_too_long');
    expect(await nameOf(OWNER)).toBe('New Member');
    expect(await setMyName('a'.repeat(80))).toEqual({ v: 'a'.repeat(80) });
  });

  it('refuses a caller who is not signed in', async () => {
    await as('');
    await expect(setMyName('Anna')).rejects.toThrow('not_authenticated');
  });
});

describe('set_business_name', () => {
  it('lets an administrator rename their own account, trimmed', async () => {
    expect(await setBusinessName(' Lakeside  Cabins ')).toEqual({ v: 'Lakeside Cabins' });
    expect(await accountName(TEAM)).toBe('Lakeside Cabins');
    expect(await accountName(OTHER)).toBe('My Account');
  });

  it('refuses staff, and changes nothing', async () => {
    await as(CLEANER);
    await expect(setBusinessName('Cleaner Co')).rejects.toThrow('not_admin');
    expect(await accountName(TEAM)).toBe('My Account');
  });

  it('refuses an empty name', async () => {
    await expect(setBusinessName('  ')).rejects.toThrow('name_required');
    await expect(setBusinessName(null)).rejects.toThrow('name_required');
    expect(await accountName(TEAM)).toBe('My Account');
  });

  it('refuses a name over 80 characters', async () => {
    await expect(setBusinessName('b'.repeat(81))).rejects.toThrow('name_too_long');
  });

  it('refuses a caller who is not signed in, or has no account', async () => {
    await as('');
    await expect(setBusinessName('Lakeside')).rejects.toThrow('not_authenticated');
    await as('00000000-0000-4000-8000-0000000000ff');
    await expect(setBusinessName('Lakeside')).rejects.toThrow('not_admin');
  });

  it('changes only the name column', async () => {
    await db.query(`UPDATE public.accounts SET subscription_status = 'active' WHERE id = $1`, [TEAM]);
    await setBusinessName('Lakeside Cabins');
    expect(await one('SELECT subscription_status FROM public.accounts WHERE id = $1', [TEAM]))
      .toEqual({ subscription_status: 'active' });
  });
});

describe('who can call them', () => {
  it.each(['set_my_name', 'set_business_name'])('%s is for signed-in users only', async (fn) => {
    const { acl } = await one<{ acl: string }>(`SELECT proacl::text AS acl FROM pg_proc WHERE proname = $1`, [fn]);
    expect(acl).toContain('authenticated=X');
    expect(acl).not.toContain('anon=X');
    // An entry starting "=X" would mean PUBLIC can execute it.
    expect(acl).not.toMatch(/[{,]=X/);
  });

  it.each(['set_my_name', 'set_business_name'])('%s runs as its owner with a fixed search path', async (fn) => {
    const row = await one<{ secdef: boolean; config: string[] }>(
      `SELECT prosecdef AS secdef, proconfig AS config FROM pg_proc WHERE proname = $1`, [fn],
    );
    expect(row.secdef).toBe(true);
    expect(row.config).toContain('search_path=public');
  });
});
