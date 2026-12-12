// @vitest-environment node
//
// Runs the real account-deletion migration in PGlite against a minimal copy of
// the tables it touches, including the production triggers that guard account
// and administrator removal. auth.uid() reads a setting this test sets.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const MIGRATIONS = resolve(__dirname, '../../supabase/migrations');
const MIGRATION = resolve(MIGRATIONS, '20261212132849_account_deletion_and_leaving.sql');
const PREVIOUS_GATE = resolve(MIGRATIONS, '20261209220611_airbnb_bookings_spotted_automatically.sql');
const PREVIOUS_ACCEPT = resolve(MIGRATIONS, '20261211182941_team_invites_need_plan.sql');

const SCHEMA = `
  CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
  CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA cron;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
  CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE
    AS $$ SELECT jsonb_build_object('email', nullif(current_setting('test.email', true), '')) $$;
  CREATE TABLE cron.jobs (name text PRIMARY KEY, schedule text, command text);
  CREATE FUNCTION cron.schedule(p_name text, p_schedule text, p_command text) RETURNS bigint
    LANGUAGE sql AS $$ INSERT INTO cron.jobs VALUES (p_name, p_schedule, p_command)
      ON CONFLICT (name) DO UPDATE SET schedule = excluded.schedule, command = excluded.command; SELECT 1::bigint $$;
  CREATE TABLE private.known_timezones (name text PRIMARY KEY);
  INSERT INTO private.known_timezones VALUES ('UTC');
  CREATE FUNCTION public.stay_looks_like_airbnb(p_source text, p_email text, p_reference text)
    RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;

  CREATE TABLE public.accounts (
    id uuid PRIMARY KEY,
    name text NOT NULL,
    subscription_status text,
    stripe_customer_id text,
    stripe_subscription_id text
  );
  CREATE TABLE public.users (
    id uuid PRIMARY KEY,
    account_id uuid REFERENCES public.accounts(id) ON DELETE CASCADE,
    role text,
    email text
  );
  CREATE TABLE public.digest_settings (
    user_id uuid PRIMARY KEY,
    account_id uuid REFERENCES public.accounts(id) ON DELETE CASCADE
  );
  CREATE TABLE public.billing_checkout_attempts (
    account_id uuid PRIMARY KEY REFERENCES public.accounts(id)
  );
  CREATE TABLE public.locations (
    id uuid PRIMARY KEY,
    account_id uuid REFERENCES public.accounts(id) ON DELETE CASCADE,
    timezone text DEFAULT 'UTC', preferred_send_hour integer DEFAULT 10,
    midstay_enabled boolean DEFAULT true, midstay_day integer DEFAULT 2,
    checkin_schedule text, usual_arrival time DEFAULT '15:00', usual_checkout time DEFAULT '11:00'
  );
  CREATE TABLE public.customers (
    id uuid PRIMARY KEY,
    account_id uuid REFERENCES public.accounts(id) ON DELETE CASCADE,
    email text
  );
  CREATE TABLE public.orders (
    id uuid PRIMARY KEY,
    location_id uuid REFERENCES public.locations(id) ON DELETE CASCADE,
    account_id uuid,
    customer_id uuid REFERENCES public.customers(id) ON DELETE CASCADE,
    status text DEFAULT 'completed', source text DEFAULT 'direct',
    checkin_date timestamptz, checkout_date timestamptz, expected_arrival time,
    created_at timestamptz DEFAULT now(), external_reference text
  );

  CREATE TABLE public.invitations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
    email text NOT NULL, role text NOT NULL DEFAULT 'staff', token text NOT NULL UNIQUE,
    status text NOT NULL DEFAULT 'pending', expires_at timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
    accepted_at timestamptz
  );

  -- Production's guards, as they are today.
  CREATE FUNCTION public.guard_account_billing_removal() RETURNS trigger
    LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'replaced by the migration'; END $$;
  CREATE TRIGGER guard_account_billing_removal BEFORE DELETE ON public.accounts
    FOR EACH ROW EXECUTE FUNCTION public.guard_account_billing_removal();
  CREATE FUNCTION public.prevent_last_admin_removal() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
  DECLARE v_remaining_admins integer; v_remaining_members integer;
  BEGIN
    IF TG_OP = 'UPDATE' AND (OLD.role IS NOT DISTINCT FROM NEW.role) THEN RETURN NEW; END IF;
    IF OLD.role <> 'admin' THEN RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END; END IF;
    SELECT count(*) FILTER (WHERE role = 'admin'), count(*) INTO v_remaining_admins, v_remaining_members
      FROM public.users WHERE account_id = OLD.account_id AND id <> OLD.id;
    IF v_remaining_members > 0 AND v_remaining_admins = 0 THEN RAISE EXCEPTION 'last_admin'; END IF;
    RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
  END $$;
  CREATE TRIGGER users_prevent_last_admin_removal BEFORE DELETE OR UPDATE ON public.users
    FOR EACH ROW EXECUTE FUNCTION public.prevent_last_admin_removal();

  -- Production's member policies, so the staff lockout is tested through RLS.
  CREATE FUNCTION public.get_current_account_id() RETURNS uuid LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public' AS $$ select account_id from public.users where id = auth.uid(); $$;
  ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
  CREATE POLICY "Users can view account members" ON public.users FOR SELECT
    USING (account_id = get_current_account_id());
  GRANT USAGE ON SCHEMA public TO authenticated;
  GRANT SELECT ON public.users TO authenticated;
`;

const TEAM = '00000000-0000-4000-8000-00000000000a';
const OTHER = '00000000-0000-4000-8000-00000000000b';
const OWNER = '00000000-0000-4000-8000-0000000000a1';
const PARTNER = '00000000-0000-4000-8000-0000000000a2';
const CLEANER = '00000000-0000-4000-8000-0000000000a3';
const STRANGER = '00000000-0000-4000-8000-0000000000b1';
const PLACE = '00000000-0000-4000-8000-0000000000c1';
const GUEST = '00000000-0000-4000-8000-0000000000d1';
const STAY = '00000000-0000-4000-8000-0000000000e1';
const ELSEWHERE = '00000000-0000-4000-8000-0000000000c2';

let db: PGlite;

const as = (uid: string) => db.query(`SELECT set_config('test.uid', $1, false)`, [uid]);
const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];
const count = async (sql: string, params: unknown[] = []) => Number((await one<{ n: number }>(sql, params)).n);
const fails = async (sql: string, params: unknown[] = []) => {
  try { await db.query(sql, params); } catch (error) { return (error as Error).message; }
  throw new Error(`Expected to fail: ${sql}`);
};

type Deletion = {
  id: string; state: string; scheduled_for: string; held_reason: string | null;
  member_ids: string[] | null; notify_emails: string[] | null; account_name: string | null;
  data_deleted_at: string | null; billing_checked_at: string | null; lease_until: string | null;
};
const schedule = (actor = OWNER) => one<{ v: { id: string; scheduled_for: string; already: boolean } }>(
  'SELECT public.schedule_account_deletion($1, $2) AS v', [TEAM, actor]);
const deletion = () => one<Deletion>(`SELECT * FROM public.account_deletions WHERE account_id = $1 ORDER BY requested_at DESC LIMIT 1`, [TEAM]);
const makeDue = () => db.query(`UPDATE public.account_deletions SET scheduled_for = now() - interval '1 minute', lease_until = null`);
const startPurge = async (billing: string) => {
  const { id } = await deletion();
  return one<Deletion>('SELECT * FROM public.start_account_purge($1, $2)', [id, billing]);
};
const purgeData = async () => (await one<{ v: boolean }>('SELECT public.purge_account_data($1) AS v', [(await deletion()).id])).v;
const isDue = async () => (await one<{ v: boolean }>(
  `SELECT public.message_send_is_due($1, 'initial', now(), true) AS v`, [STAY])).v;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SCHEMA);
  await db.exec(readFileSync(MIGRATION, 'utf8'));
}, 60_000);

afterAll(async () => {
  await db?.close();
});

beforeEach(async () => {
  await db.exec(`RESET ROLE; TRUNCATE public.invitations, public.account_deletions, public.billing_checkout_attempts, public.digest_settings,
    public.orders, public.customers, public.locations, public.users, public.accounts CASCADE`);
  await db.query(`INSERT INTO public.accounts (id, name, subscription_status) VALUES
    ($1, 'Gransäng', 'inactive'), ($2, 'Elsewhere', 'active')`, [TEAM, OTHER]);
  await db.query(`INSERT INTO public.users (id, account_id, role, email) VALUES
    ($1, $5, 'admin', 'owner@example.com'), ($2, $5, 'admin', 'partner@example.com'),
    ($3, $5, 'staff', 'cleaner@example.com'), ($4, $6, 'admin', 'stranger@example.com')`,
  [OWNER, PARTNER, CLEANER, STRANGER, TEAM, OTHER]);
  await db.query(`INSERT INTO public.digest_settings VALUES ($1, $2), ($3, $2)`, [OWNER, TEAM, CLEANER]);
  await db.query(`INSERT INTO public.locations (id, account_id) VALUES ($1, $2), ($3, $4)`, [PLACE, TEAM, ELSEWHERE, OTHER]);
  await db.query(`INSERT INTO public.customers (id, account_id, email) VALUES ($1, $2, 'guest@example.com')`, [GUEST, TEAM]);
  await db.query(`INSERT INTO public.orders (id, location_id, account_id, customer_id, checkin_date, checkout_date)
    VALUES ($1, $2, $3, $4, now() - interval '2 days', date_trunc('day', now()))`, [STAY, PLACE, TEAM, GUEST]);
  await as(OWNER);
});

describe('schedule_account_deletion', () => {
  it('schedules deletion 14 days out, once', async () => {
    const first = await schedule();
    expect(first.v.already).toBe(false);
    const days = (Date.parse(first.v.scheduled_for) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(13.99);
    expect(days).toBeLessThan(14.01);
    const again = await schedule(PARTNER);
    expect(again.v).toEqual({ ...first.v, already: true });
    expect(await count('SELECT count(*) AS n FROM public.account_deletions')).toBe(1);
  });

  it('refuses staff, strangers and a plan that still bills', async () => {
    expect(await fails('SELECT public.schedule_account_deletion($1, $2)', [TEAM, CLEANER])).toContain('not_admin');
    expect(await fails('SELECT public.schedule_account_deletion($1, $2)', [TEAM, STRANGER])).toContain('not_admin');
    for (const status of ['active', 'trialing', 'past_due', 'unpaid', 'incomplete']) {
      await db.query('UPDATE public.accounts SET subscription_status = $2 WHERE id = $1', [TEAM, status]);
      expect(await fails('SELECT public.schedule_account_deletion($1, $2)', [TEAM, OWNER])).toContain('plan_active');
    }
    expect(await count('SELECT count(*) AS n FROM public.account_deletions')).toBe(0);
  });

  it('allows a plan that has ended', async () => {
    await db.query(`UPDATE public.accounts SET subscription_status = 'canceled', stripe_customer_id = 'cus_1' WHERE id = $1`, [TEAM]);
    expect((await schedule()).v.already).toBe(false);
  });
});

describe('while deletion is scheduled', () => {
  it('stops every guest message, and starts them again when kept', async () => {
    expect(await isDue()).toBe(true);
    await schedule();
    expect(await isDue()).toBe(false);
    expect(await one('SELECT public.cancel_account_deletion() AS v')).toEqual({ v: true });
    expect(await isDue()).toBe(true);
  });

  it('takes staff out of the account but leaves them their own row', async () => {
    const visible = async (uid: string) => {
      await as(uid);
      await db.exec('SET ROLE authenticated');
      const rows = (await db.query<{ id: string }>('SELECT id FROM public.users ORDER BY id')).rows.map(r => r.id);
      await db.exec('RESET ROLE');
      return rows;
    };
    expect(await visible(CLEANER)).toEqual([OWNER, PARTNER, CLEANER]);
    await schedule();
    await as(CLEANER);
    expect(await one('SELECT public.get_current_account_id() AS v')).toEqual({ v: null });
    expect(await visible(CLEANER)).toEqual([CLEANER]);
    await as(OWNER);
    expect(await one('SELECT public.get_current_account_id() AS v')).toEqual({ v: TEAM });
    expect(await visible(OWNER)).toEqual([OWNER, PARTNER, CLEANER]);
  });

  it('tells every member the date, and nobody else', async () => {
    const status = async (uid: string) => {
      await as(uid);
      return (await one<{ v: { state: string; scheduled_for: string } | null }>('SELECT public.my_account_deletion() AS v')).v;
    };
    expect(await status(CLEANER)).toBeNull();
    const { v } = await schedule();
    expect(await status(CLEANER)).toMatchObject({ state: 'scheduled', held_reason: null });
    expect(Date.parse((await status(OWNER))!.scheduled_for)).toBe(Date.parse(v.scheduled_for));
    expect(await status(STRANGER)).toBeNull();
  });
});

describe('cancel_account_deletion', () => {
  it('lets an administrator keep the account, and gives staff access back', async () => {
    await schedule();
    await as(PARTNER);
    expect(await one('SELECT public.cancel_account_deletion() AS v')).toEqual({ v: true });
    expect((await deletion()).state).toBe('canceled');
    await as(CLEANER);
    expect(await one('SELECT public.get_current_account_id() AS v')).toEqual({ v: TEAM });
    expect(await one('SELECT public.cancel_account_deletion() AS v').catch(e => e.message)).toContain('not_admin');
  });

  it('says false when nothing is scheduled, and refuses once the purge has started', async () => {
    expect(await one('SELECT public.cancel_account_deletion() AS v')).toEqual({ v: false });
    await schedule();
    await makeDue();
    await startPurge('clear');
    expect(await fails('SELECT public.cancel_account_deletion()')).toContain('deletion_in_progress');
  });

  it('can keep a held deletion', async () => {
    await schedule();
    await makeDue();
    await startPurge('unknown');
    expect(await one('SELECT public.cancel_account_deletion() AS v')).toEqual({ v: true });
  });
});

describe('leave_team', () => {
  it('removes only the caller, and their summary settings', async () => {
    await as(CLEANER);
    await db.query('SELECT public.leave_team()');
    expect(await count('SELECT count(*) AS n FROM public.users WHERE id = $1', [CLEANER])).toBe(0);
    expect(await count('SELECT count(*) AS n FROM public.digest_settings WHERE user_id = $1', [CLEANER])).toBe(0);
    expect(await count('SELECT count(*) AS n FROM public.users WHERE account_id = $1', [TEAM])).toBe(2);
    expect(await count('SELECT count(*) AS n FROM public.accounts WHERE id = $1', [TEAM])).toBe(1);
    expect(await count('SELECT count(*) AS n FROM public.orders')).toBe(1);
  });

  it('lets an administrator leave while another one stays, and never the last one', async () => {
    await as(PARTNER);
    await db.query('SELECT public.leave_team()');
    await as(OWNER);
    expect(await fails('SELECT public.leave_team()')).toContain('last_admin');
    await as(STRANGER);
    expect(await fails('SELECT public.leave_team()')).toContain('last_admin');
    expect(await count('SELECT count(*) AS n FROM public.users WHERE id IN ($1, $2)', [OWNER, STRANGER])).toBe(2);
  });

  it('lets someone who left join a team again by invitation', async () => {
    await as(CLEANER);
    await db.query('SELECT public.leave_team()');
    await db.query(`INSERT INTO public.invitations (account_id, email, role, token) VALUES ($1, 'cleaner@example.com', 'staff', 'tok-1')`, [OTHER]);
    await db.query(`SELECT set_config('test.email', 'cleaner@example.com', false)`);
    expect(await one(`SELECT public.accept_invitation('tok-1') AS v`)).toEqual({ v: { account_id: OTHER, role: 'staff' } });
    expect(await one('SELECT account_id, role, email FROM public.users WHERE id = $1', [CLEANER]))
      .toEqual({ account_id: OTHER, role: 'staff', email: 'cleaner@example.com' });
    expect(await one(`SELECT status FROM public.invitations WHERE token = 'tok-1'`)).toEqual({ status: 'accepted' });
    // Accepting the same link again changes nothing.
    await expect(db.query(`SELECT public.accept_invitation('tok-1')`)).rejects.toThrow('invite_invalid');
  });

  it('needs a signed-in member', async () => {
    await as('');
    expect(await fails('SELECT public.leave_team()')).toContain('not_authenticated');
    await as('00000000-0000-4000-8000-0000000000ff');
    expect(await fails('SELECT public.leave_team()')).toContain('not_a_member');
  });
});

describe('the purge', () => {
  it('claims only due deletions, and not twice while leased', async () => {
    await schedule();
    expect((await db.query('SELECT * FROM public.claim_account_deletions(5)')).rows).toHaveLength(0);
    await makeDue();
    expect((await db.query('SELECT * FROM public.claim_account_deletions(5)')).rows).toHaveLength(1);
    expect((await db.query('SELECT * FROM public.claim_account_deletions(5)')).rows).toHaveLength(0);
  });

  it('holds while a plan bills, or while billing could not be checked', async () => {
    await schedule();
    await makeDue();
    expect(await startPurge('live')).toMatchObject({ state: 'held', held_reason: 'plan_active' });
    expect(await startPurge('unknown')).toMatchObject({ state: 'held', held_reason: 'billing_unchecked' });
    await db.query(`UPDATE public.accounts SET subscription_status = 'active' WHERE id = $1`, [TEAM]);
    expect(await startPurge('clear')).toMatchObject({ state: 'held', held_reason: 'plan_active' });
    // Held deletions are claimed again on the next run.
    expect((await db.query('SELECT * FROM public.claim_account_deletions(5)')).rows).toHaveLength(1);
  });

  it('notes the members and administrators to email, then deletes the account in one go', async () => {
    await db.query(`UPDATE public.accounts SET subscription_status = 'canceled', stripe_customer_id = 'cus_1' WHERE id = $1`, [TEAM]);
    await db.query('INSERT INTO public.billing_checkout_attempts VALUES ($1)', [TEAM]);
    await schedule();
    await makeDue();
    const started = await startPurge('clear');
    expect(started).toMatchObject({ state: 'purging', account_name: 'Gransäng' });
    expect([...started.member_ids!].sort()).toEqual([OWNER, PARTNER, CLEANER].sort());
    expect([...started.notify_emails!].sort()).toEqual(['owner@example.com', 'partner@example.com']);
    // Starting again (a resumed run) changes nothing.
    expect(await startPurge('unknown')).toMatchObject({ state: 'purging', member_ids: started.member_ids });

    expect(await purgeData()).toBe(true);
    for (const table of ['accounts', 'users', 'locations', 'customers', 'orders', 'digest_settings', 'billing_checkout_attempts']) {
      const column = table === 'accounts' ? 'id' : 'account_id';
      expect(await count(`SELECT count(*) AS n FROM public.${table} WHERE ${column} = $1`, [TEAM])).toBe(0);
    }
    expect((await deletion()).data_deleted_at).not.toBeNull();
    // A resumed run finds the data step done.
    expect(await purgeData()).toBe(false);
    // The other account is untouched.
    expect(await count('SELECT count(*) AS n FROM public.users WHERE account_id = $1', [OTHER])).toBe(1);
    expect(await count('SELECT count(*) AS n FROM public.locations WHERE account_id = $1', [OTHER])).toBe(1);
  });

  it('won’t delete data before the purge has started, or if a plan started meanwhile', async () => {
    await schedule();
    expect(await fails('SELECT public.purge_account_data($1)', [(await deletion()).id])).toContain('deletion_not_started');
    await makeDue();
    await startPurge('clear');
    await db.query(`UPDATE public.accounts SET subscription_status = 'active' WHERE id = $1`, [TEAM]);
    expect(await fails('SELECT public.purge_account_data($1)', [(await deletion()).id])).toContain('plan_active');
    expect(await count('SELECT count(*) AS n FROM public.users WHERE account_id = $1', [TEAM])).toBe(3);
  });

  it('still refuses to delete an account with billing history any other way', async () => {
    await db.query(`UPDATE public.accounts SET subscription_status = 'canceled', stripe_customer_id = 'cus_1' WHERE id = $1`, [TEAM]);
    expect(await fails('DELETE FROM public.accounts WHERE id = $1', [TEAM])).toContain('removal requires review');
    await schedule();
    expect(await fails('DELETE FROM public.accounts WHERE id = $1', [TEAM])).toContain('removal requires review');
  });
});

describe('permissions', () => {
  it('lets signed-in people run only their own actions', async () => {
    const can = async (role: string, fn: string) =>
      (await one<{ v: boolean }>(`SELECT has_function_privilege($1, $2, 'EXECUTE') AS v`, [role, fn])).v;
    for (const fn of ['public.my_account_deletion()', 'public.cancel_account_deletion()', 'public.leave_team()']) {
      expect(await can('authenticated', fn)).toBe(true);
      expect(await can('anon', fn)).toBe(false);
    }
    for (const fn of ['public.schedule_account_deletion(uuid,uuid)', 'public.claim_account_deletions(integer)',
      'public.start_account_purge(uuid,text)', 'public.purge_account_data(uuid)']) {
      expect(await can('authenticated', fn)).toBe(false);
      expect(await can('anon', fn)).toBe(false);
      expect(await can('service_role', fn)).toBe(true);
    }
    for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
      expect((await one<{ v: boolean }>(`SELECT has_table_privilege('authenticated', 'public.account_deletions', $1) AS v`, [privilege])).v).toBe(false);
    }
  });

  it('schedules the hourly purge run', async () => {
    const job = await one<{ schedule: string; command: string }>(`SELECT schedule, command FROM cron.jobs WHERE name = 'invoke-account-deletions'`);
    expect(job.schedule).toBe('20 * * * *');
    expect(job.command).toContain('/functions/v1/delete-account');
    expect(job.command).toContain('private.cron_auth_header()');
  });
});

describe('accept_invitation', () => {
  it('is the previous version with only the no-membership case changed', () => {
    const body = (file: string) => {
      const sql = readFileSync(file, 'utf8');
      const start = sql.indexOf('CREATE OR REPLACE FUNCTION public.accept_invitation');
      return sql.slice(start, sql.indexOf('\n$$;', start));
    };
    const before = body(PREVIOUS_ACCEPT).replace(
      "  IF v_old_account IS NULL THEN\n    RAISE EXCEPTION 'invite_invalid';\n  END IF;\n", '<NO MEMBERSHIP>\n');
    const after = body(MIGRATION).replace(/ {2}-- Someone who left[\s\S]*?RETURN jsonb_build_object\([^\n]*\n {2}END IF;\n/, '<NO MEMBERSHIP>\n');
    expect(before).toContain('<NO MEMBERSHIP>');
    expect(after).toBe(before);
  });
});

describe('message_send_is_due', () => {
  it('is the previous version with only the closing-account check added', () => {
    const body = (file: string) => {
      const sql = readFileSync(file, 'utf8');
      const start = sql.indexOf('CREATE OR REPLACE FUNCTION public.message_send_is_due');
      return sql.slice(start, sql.indexOf('$function$;', sql.indexOf('$function$', start) + 10));
    };
    const added = body(MIGRATION).replace(/\n {2}-- An account being deleted[^\n]*\n[^\n]*\n[^\n]*end if;/, '');
    expect(added).toBe(body(PREVIOUS_GATE));
    expect(body(MIGRATION)).not.toBe(body(PREVIOUS_GATE));
  });
});
