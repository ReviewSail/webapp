-- Team records, names and daily limits, before sign-up opens to strangers.
--
--   1. An administrator may change a teammate's role, remove them and withdraw
--      an invitation. The rest of those rows (addresses above all, which
--      ReviewSail emails) is written by sign-up, accept_invitation() and the
--      invite-team-member function only.
--   2. The business name, which invites show to people outside ReviewSail,
--      follows the rule property names have: no web address, email address or
--      phone number, and 80 characters at most. Sign-up falls back to its usual
--      placeholder instead of failing.
--   3. Each account gets a number of invites, AI reply drafts and notes to
--      ReviewSail per 24 hours. The edge functions ask take_daily_allowance()
--      first, so this must be live before they are deployed.
--
-- Needs public.has_contact_details (20261217054924).

-- 1. Team records --------------------------------------------------------------

-- Row-level security already keeps each account to its own rows. These say
-- which columns: revoking the table's UPDATE takes every column with it.
revoke insert, update on public.users from anon, authenticated;
grant update (role) on public.users to authenticated;
revoke insert, update, delete on public.invitations from anon, authenticated;
grant update (status) on public.invitations to authenticated;

-- 2. Names ---------------------------------------------------------------------

create or replace function public.set_business_name(p_name text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_user_id uuid := auth.uid();
  v_account uuid;
  v_role    text;
  v_name    text := nullif(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), '');
begin
  if v_user_id is null then
    raise exception 'not_authenticated';
  end if;

  select account_id, role into v_account, v_role from public.users where id = v_user_id;
  if v_account is null or v_role is distinct from 'admin' then
    raise exception 'not_admin';
  end if;

  if v_name is null then
    raise exception 'name_required';
  end if;
  if char_length(v_name) > 80 then
    raise exception 'name_too_long';
  end if;
  if public.has_contact_details(v_name) then
    raise exception 'name_contact_details';
  end if;

  update public.accounts set name = v_name where id = v_account;
  return v_name;
end;
$$;

-- As production runs it today, with the name given at sign-up checked first.
create or replace function public.handle_new_auth_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  new_account_id uuid;
  new_location_id uuid;
  v_name text := nullif(btrim(regexp_replace(coalesce(new.raw_user_meta_data->>'full_name', ''), '\s+', ' ', 'g')), '');
begin
  if char_length(v_name) > 80 or public.has_contact_details(v_name) then
    v_name := null;
  end if;

  insert into public.accounts (name)
  values (coalesce(v_name, 'My Account'))
  returning id into new_account_id;

  insert into public.users (id, account_id, role, email, full_name)
  values (new.id, new_account_id, 'admin', new.email, coalesce(v_name, 'New Member'));

  insert into public.locations (account_id, name, timezone)
  values (new_account_id, 'Main Location', 'UTC')
  returning id into new_location_id;

  insert into public.message_templates (location_id, type, template_text)
  values
    (new_location_id, 'email',
     'Hi {firstName}, thanks for staying at {locationName}! If you have a moment, we''d love to hear how it went: {reviewLink}'),
    (new_location_id, 'sms',
     'Hi {firstName}, thanks for staying at {locationName}! How did we do? {reviewLink} Reply STOP to opt out'),
    (new_location_id, 'sms_reminder',
     'Hi {firstName}, still keen to hear how your stay at {locationName} went: {reviewLink} Reply STOP to opt out');

  return new;
end;
$$;

alter table public.accounts
  add constraint accounts_name_no_contact_details check (not public.has_contact_details(name)),
  add constraint accounts_name_length check (char_length(name) <= 80);

-- 3. Daily limits --------------------------------------------------------------

create table private.account_actions (
  id bigint generated always as identity primary key,
  account_id uuid not null references public.accounts(id) on delete cascade,
  kind text not null,
  created_at timestamptz not null default now()
);
create index account_actions_recent on private.account_actions (account_id, kind, created_at);
alter table private.account_actions enable row level security;
revoke all on private.account_actions from public, anon, authenticated, service_role;

-- One more of this kind for this account? Counts it when the answer is yes.
create function public.take_daily_allowance(p_account_id uuid, p_kind text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_limit integer := case p_kind
    when 'invite' then 10
    when 'reply_draft' then 50
    when 'app_feedback' then 20
  end;
  v_used integer;
begin
  if p_account_id is null or v_limit is null then
    raise exception 'Unknown allowance' using errcode = '22023';
  end if;
  -- Two requests at once must not both take the last one.
  perform pg_advisory_xact_lock(hashtextextended(p_account_id::text || p_kind, 7914));
  delete from private.account_actions a
    where a.account_id = p_account_id and a.kind = p_kind and a.created_at <= now() - interval '24 hours';
  select count(*) into v_used from private.account_actions a
    where a.account_id = p_account_id and a.kind = p_kind;
  if v_used >= v_limit then
    return jsonb_build_object('allowed', false, 'limit', v_limit);
  end if;
  insert into private.account_actions (account_id, kind) values (p_account_id, p_kind);
  return jsonb_build_object('allowed', true, 'limit', v_limit);
end;
$$;
revoke all on function public.take_daily_allowance(uuid, text) from public, anon, authenticated;
grant execute on function public.take_daily_allowance(uuid, text) to service_role;
