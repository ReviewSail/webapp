// Isolated PostgreSQL rehearsal. Install @electric-sql/pglite@0.3.14 outside the
// application and provide its module path in PGLITE_MODULE_PATH. No hosted data.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { PGlite } = await import(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite');
const db = new PGlite();
try {
  await db.exec(`
    create role anon; create role authenticated;
    create schema private; create schema guest_feedback_api;
    grant usage on schema public, guest_feedback_api to anon, authenticated;
    create table public.locations (
      id uuid primary key default gen_random_uuid(), account_id uuid not null,
      name text, recovery_email text
    );
    alter table public.locations enable row level security;
    grant select, insert, update, delete on public.locations to authenticated;
    create policy account_scope on public.locations to authenticated
      using (account_id::text = current_setting('test.account', true))
      with check (account_id::text = current_setting('test.account', true));
    insert into public.locations (id, account_id, name, recovery_email) values
      ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Gransäng Loft House', 'mike@example.invalid'),
      ('22222222-2222-4222-8222-222222222222', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Main Location', null);
  `);
  await db.exec(await readFile(new URL('../supabase/migrations/20261128214650_permanent_property_help_links.sql', import.meta.url), 'utf8'));
  const rows = async (sql) => (await db.query(sql)).rows;
  const first = '11111111-1111-4111-8111-111111111111';
  assert.equal((await rows(`select public_help_slug from public.locations where id='${first}'`))[0].public_help_slug, 'gransang-loft-house');
  assert.equal((await rows("select public_help_slug from public.locations where name='Main Location'"))[0].public_help_slug, null);
  await db.exec("update public.locations set name='Gransäng Loft House' where name='Main Location'");
  const duplicate = (await rows("select public_help_slug from public.locations where id='22222222-2222-4222-8222-222222222222'"))[0].public_help_slug;
  assert.match(duplicate, /^gransang-loft-house-[a-f0-9]{6}$/);
  await db.exec(`update public.locations set name='Renamed House', public_help_slug='stolen-address' where id='${first}'`);
  assert.equal((await rows(`select public_help_slug from public.locations where id='${first}'`))[0].public_help_slug, 'gransang-loft-house');
  await db.exec(`set role anon`);
  const context = (await rows("select * from public.get_property_help_context('gransang-loft-house')"))[0];
  assert.deepEqual(context, { location_id: first, location_name: 'Renamed House', recovery_email: 'mike@example.invalid' });
  assert.equal((await rows("select * from public.get_property_help_context('missing')")).length, 0);
  await assert.rejects(db.query('select * from public.locations'), /permission denied/);
  await assert.rejects(db.query('select * from private.property_help_slug_reservations'), /permission denied/);
  await db.exec(`reset role; set role authenticated; set "test.account"='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'`);
  assert.equal((await rows('select id from public.locations')).length, 1);
  await db.exec(`update public.locations set name='Cross-account overwrite' where id='${first}'`);
  await db.exec(`reset role`);
  assert.equal((await rows(`select name from public.locations where id='${first}'`))[0].name, 'Renamed House');
  await db.exec(`delete from public.locations where id='${first}'`);
  assert.equal((await rows("select * from public.get_property_help_context('gransang-loft-house')")).length, 0);
  await db.exec("insert into public.locations(account_id,name,public_help_slug) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Gransäng Loft House','gransang-loft-house')");
  const replacement = (await rows("select public_help_slug from public.locations where account_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'"))[0].public_help_slug;
  assert.match(replacement, /^gransang-loft-house-[a-f0-9]{6}$/);
  assert.equal((await rows("select * from public.get_property_help_context('gransang-loft-house')")).length, 0);
  await db.exec("insert into public.locations(account_id,name) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','東京'), ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',repeat('a',200))");
  assert.equal((await rows("select bool_and(length(public_help_slug)<=72) ok from public.locations"))[0].ok, true);
  assert.equal((await rows("select public_help_slug from public.locations where name='東京'"))[0].public_help_slug, 'property');
  console.log('PASS: backfill, Swedish accents, delayed setup assignment, duplicate names, immutable address, public context, anonymous isolation, tenant isolation, deletion reservations, fallback and length limits.');
} finally { await db.close(); }
