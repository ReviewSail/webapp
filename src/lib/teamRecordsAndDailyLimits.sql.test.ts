// @vitest-environment node
//
// Runs the real migration in PGlite, as the signed-in person, with the access
// production gives them today: every column granted, and row rules on top.
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const MIGRATIONS = resolve(__dirname, '../../supabase/migrations');
const SIGN_UP = resolve(__dirname, '../../supabase/legacy-migrations/0021_sms_templates.sql');
const file = (suffix: string) =>
  readFileSync(resolve(MIGRATIONS, readdirSync(MIGRATIONS).find(name => name.endsWith(suffix))!), 'utf8');
/** One function's definition, as a migration wrote it. */
const fn = (suffix: string, name: string, text = file(suffix)) => {
  const match = text.match(new RegExp(`create (?:or replace )?function public\\.${name}\\s*\\([\\s\\S]*?\\bas\\s+(\\$\\w*\\$)[\\s\\S]*?\\1;`, 'i'));
  if (!match) throw new Error(`${name} not found in ${suffix}`);
  return match[0];
};

const SCHEMA = `
  CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;
  CREATE SCHEMA auth; CREATE SCHEMA private;
  GRANT USAGE ON SCHEMA public, auth TO authenticated, anon, service_role;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
  CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, raw_user_meta_data jsonb);

  CREATE TABLE public.accounts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, subscription_status text DEFAULT 'inactive');
  CREATE TABLE public.users (id uuid PRIMARY KEY, account_id uuid REFERENCES public.accounts(id) ON DELETE CASCADE,
    role text, email text, full_name text, created_at timestamptz DEFAULT now());
  CREATE TABLE public.locations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE, name text, timezone text);
  CREATE TABLE public.message_templates (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE, type text, template_text text NOT NULL);
  CREATE TABLE public.invitations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE, email text NOT NULL, role text NOT NULL DEFAULT 'staff',
    token text NOT NULL UNIQUE, status text NOT NULL DEFAULT 'pending', created_at timestamptz NOT NULL DEFAULT now());
  GRANT ALL ON public.accounts, public.users, public.locations, public.invitations TO authenticated, service_role;

  CREATE FUNCTION public.get_current_account_id() RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path = public
    AS $$ SELECT account_id FROM public.users WHERE id = auth.uid() $$;
  CREATE FUNCTION public.is_current_user_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
    AS $$ SELECT EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND role = 'admin') $$;
  ALTER TABLE public.accounts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.invitations ENABLE ROW LEVEL SECURITY;
  CREATE POLICY own_account ON public.accounts FOR SELECT TO authenticated USING (id = public.get_current_account_id() AND public.is_current_user_admin());
  CREATE POLICY members_manage ON public.users FOR ALL TO authenticated
    USING (account_id = public.get_current_account_id() AND public.is_current_user_admin())
    WITH CHECK (account_id = public.get_current_account_id() AND public.is_current_user_admin());
  CREATE POLICY invitations_manage ON public.invitations FOR ALL TO authenticated
    USING (account_id = public.get_current_account_id() AND public.is_current_user_admin())
    WITH CHECK (account_id = public.get_current_account_id() AND public.is_current_user_admin());
`;

const TEAM = '00000000-0000-4000-8000-00000000000a';
const OTHER = '00000000-0000-4000-8000-00000000000b';
const OWNER = '00000000-0000-4000-8000-0000000000a1';
const CLEANER = '00000000-0000-4000-8000-0000000000a2';
const STRANGER = '00000000-0000-4000-8000-0000000000b1';
const NEWCOMER = '00000000-0000-4000-8000-0000000000c1';

let db: PGlite;

const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];
/** Runs one statement as that role, with that person signed in. */
const as = async (role: 'authenticated' | 'anon' | 'service_role', uid: string | null, sql: string, params: unknown[] = []) => {
  await db.query(`SELECT set_config('test.uid', $1, false)`, [uid ?? '']);
  await db.exec(`SET ROLE ${role}`);
  try {
    return await db.query<Record<string, any>>(sql, params);
  } finally {
    await db.exec('RESET ROLE');
  }
};
const owner = (sql: string, params: unknown[] = []) => as('authenticated', OWNER, sql, params);
const take = async (account: string, kind: string) =>
  (await as('service_role', null, 'SELECT public.take_daily_allowance($1, $2) AS v', [account, kind])).rows[0].v as { allowed: boolean; limit: number };
const signUp = async (details: Record<string, string>) => {
  await db.query('INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ($1, $2, $3)', [NEWCOMER, 'new@example.com', JSON.stringify(details)]);
  return one<{ business: string; person: string }>(
    'SELECT a.name AS business, u.full_name AS person FROM public.users u JOIN public.accounts a ON a.id = u.account_id WHERE u.id = $1', [NEWCOMER]);
};

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SCHEMA);
  await db.exec(fn('0021_sms_templates.sql', 'handle_new_auth_user', readFileSync(SIGN_UP, 'utf8')));
  await db.exec('CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user()');
  await db.exec(fn('_account_and_member_names.sql', 'set_business_name'));
  await db.exec(fn('_sending_limits_and_sender_approval.sql', 'has_contact_details'));
  await db.exec(file('_team_records_and_daily_limits.sql'));
}, 60_000);

afterAll(async () => {
  await db?.close();
});

beforeEach(async () => {
  await db.exec('TRUNCATE public.accounts, auth.users CASCADE');
  await db.query(`INSERT INTO public.accounts (id, name) VALUES ($1, 'My Account'), ($2, 'My Account')`, [TEAM, OTHER]);
  await db.query(
    `INSERT INTO public.users (id, account_id, role, email) VALUES
       ($1, $4, 'admin', 'owner@example.com'), ($2, $4, 'staff', 'cleaner@example.com'), ($3, $5, 'admin', 'stranger@example.com')`,
    [OWNER, CLEANER, STRANGER, TEAM, OTHER]);
  await db.query(`INSERT INTO public.invitations (account_id, email, token) VALUES ($1, 'sam@example.com', 'tok-1')`, [TEAM]);
});

describe('what an administrator may change about the team', () => {
  it('can change a teammate’s role and remove them', async () => {
    expect((await owner(`UPDATE public.users SET role = 'admin' WHERE id = $1`, [CLEANER])).affectedRows).toBe(1);
    expect((await owner('DELETE FROM public.users WHERE id = $1', [CLEANER])).affectedRows).toBe(1);
  });

  it.each(['email', 'full_name', 'created_at'])('cannot rewrite anyone’s %s', async (column) => {
    const value = column === 'created_at' ? '2020-01-01' : 'victim@example.org';
    await expect(owner(`UPDATE public.users SET ${column} = $1 WHERE id = $2`, [value, OWNER])).rejects.toThrow(/permission denied/);
  });

  it('cannot point a record at another person’s sign-in', async () => {
    await expect(owner('UPDATE public.users SET id = $1 WHERE id = $2', [NEWCOMER, CLEANER])).rejects.toThrow(/permission denied/);
  });

  it('cannot add someone to the team without an invitation they accept', async () => {
    await expect(owner(`INSERT INTO public.users (id, account_id, role, email) VALUES ($1, $2, 'staff', 'x@example.org')`, [NEWCOMER, TEAM]))
      .rejects.toThrow(/permission denied/);
  });

  it('can withdraw an invitation', async () => {
    expect((await owner(`UPDATE public.invitations SET status = 'revoked' WHERE token = 'tok-1'`)).affectedRows).toBe(1);
  });

  it('cannot write invitations by hand', async () => {
    await expect(owner(`INSERT INTO public.invitations (account_id, email, token) VALUES ($1, 'x@example.org', 'mine')`, [TEAM])).rejects.toThrow(/permission denied/);
    await expect(owner(`UPDATE public.invitations SET email = 'x@example.org'`)).rejects.toThrow(/permission denied/);
    await expect(owner('DELETE FROM public.invitations')).rejects.toThrow(/permission denied/);
  });

  it('still lets the invite function write them', async () => {
    const added = await as('service_role', null, `INSERT INTO public.invitations (account_id, email, token) VALUES ($1, 'y@example.org', 'theirs') RETURNING id`, [TEAM]);
    expect(added.rows).toHaveLength(1);
  });
});

describe('take_daily_allowance', () => {
  it.each([['invite', 10], ['reply_draft', 50], ['app_feedback', 20]])('allows %s %i times in 24 hours, then refuses', async (kind, limit) => {
    for (let i = 0; i < limit; i++) expect(await take(TEAM, kind)).toEqual({ allowed: true, limit });
    expect(await take(TEAM, kind)).toEqual({ allowed: false, limit });
    expect(await take(TEAM, kind)).toEqual({ allowed: false, limit });
  });

  it('counts each account and each kind on its own', async () => {
    for (let i = 0; i < 11; i++) await take(TEAM, 'invite');
    expect((await take(OTHER, 'invite')).allowed).toBe(true);
    expect((await take(TEAM, 'app_feedback')).allowed).toBe(true);
  });

  it('opens again 24 hours later, and a refusal doesn’t push that back', async () => {
    for (let i = 0; i < 10; i++) await take(TEAM, 'invite');
    await db.exec(`UPDATE private.account_actions SET created_at = created_at - interval '23 hours 59 minutes'`);
    expect((await take(TEAM, 'invite')).allowed).toBe(false);
    await db.exec(`UPDATE private.account_actions SET created_at = created_at - interval '2 minutes'`);
    expect((await take(TEAM, 'invite')).allowed).toBe(true);
  });

  it('keeps no more than it needs to count', async () => {
    await take(TEAM, 'invite');
    await db.exec(`UPDATE private.account_actions SET created_at = created_at - interval '25 hours'`);
    await take(TEAM, 'invite');
    expect((await one<{ n: number }>('SELECT count(*)::int AS n FROM private.account_actions')).n).toBe(1);
  });

  it('refuses a kind it doesn’t know', async () => {
    await expect(take(TEAM, 'anything')).rejects.toThrow(/Unknown allowance/);
    await expect(take(TEAM, null as unknown as string)).rejects.toThrow(/Unknown allowance/);
  });

  it('is out of reach for hosts and strangers', async () => {
    for (const [role, uid] of [['authenticated', OWNER], ['anon', null]] as const) {
      await expect(as(role, uid, `SELECT public.take_daily_allowance($1, 'invite')`, [TEAM])).rejects.toThrow(/permission denied/);
      await expect(as(role, uid, 'DELETE FROM private.account_actions')).rejects.toThrow(/permission denied/);
    }
  });

  it('goes with the account when it is deleted', async () => {
    await take(TEAM, 'invite');
    await db.query('DELETE FROM public.accounts WHERE id = $1', [TEAM]);
    expect((await one<{ n: number }>('SELECT count(*)::int AS n FROM private.account_actions')).n).toBe(0);
  });
});

describe('the business name shown in invites', () => {
  it('saves an ordinary name', async () => {
    expect((await owner(`SELECT public.set_business_name('Gransäng  Loft House') AS v`)).rows[0].v).toBe('Gransäng Loft House');
  });

  it.each(['Pay at parcel-fee.com', 'Call +46 70 123 45 67', 'help@bank.example'])('refuses “%s”', async (name) => {
    await expect(owner('SELECT public.set_business_name($1)', [name])).rejects.toThrow(/name_contact_details/);
    expect((await one<{ name: string }>('SELECT name FROM public.accounts WHERE id = $1', [TEAM])).name).toBe('My Account');
  });

  it('is refused by the table itself, whoever writes it', async () => {
    await expect(as('service_role', null, `UPDATE public.accounts SET name = 'Pay at parcel-fee.com'`)).rejects.toThrow(/accounts_name_no_contact_details/);
    await expect(as('service_role', null, `UPDATE public.accounts SET name = repeat('x', 81)`)).rejects.toThrow(/accounts_name_length/);
  });
});

describe('names given at sign-up', () => {
  it('keeps an ordinary one', async () => {
    expect(await signUp({ full_name: ' Anna  Berg ' })).toEqual({ business: 'Anna Berg', person: 'Anna Berg' });
  });

  it('uses the placeholders when none is given', async () => {
    expect(await signUp({})).toEqual({ business: 'My Account', person: 'New Member' });
    await db.exec('TRUNCATE public.accounts, auth.users CASCADE');
    expect(await signUp({ full_name: '   ' })).toEqual({ business: 'My Account', person: 'New Member' });
  });

  it.each(['Your parcel is held, pay at parcel-fee.com', 'Call +46 70 123 45 67', 'x'.repeat(81)])('signs up “%s” under the placeholders', async (name) => {
    expect(await signUp({ full_name: name })).toEqual({ business: 'My Account', person: 'New Member' });
  });

  it('still sets up the first property and its three messages', async () => {
    await signUp({ full_name: 'Anna Berg' });
    expect(await one(`SELECT l.name, l.timezone, count(t.id)::int AS messages FROM public.locations l JOIN public.message_templates t ON t.location_id = l.id GROUP BY 1, 2`))
      .toEqual({ name: 'Main Location', timezone: 'UTC', messages: 3 });
  });
});
