-- Self-service account deletion, and leaving a team (owner asked, 2026-12-12).
-- Replaces the hold that sent deletion requests to email. The old flow deleted
-- tenant data before billing and sign-ins and could stop halfway
-- (audit/STEP_6_CHECKOUT_AND_DELETION_SAFEGUARDS.md); this one can't.
--
-- Deleting an account
--   delete-account checks the typed name, the admin's password and billing
--   (read-only at Stripe), then calls schedule_account_deletion(). Nothing is
--   deleted for 14 days. Until then:
--     * message_send_is_due() is false for every stay: no guest is messaged;
--     * get_current_account_id() is null for staff: they see nothing;
--     * admins see a banner and can keep the account (cancel_account_deletion).
--   Every hour the cron job below calls delete-account, which works through
--   due deletions in steps. Each step is recorded here, so a failure halfway
--   is picked up again on the next run rather than left half done:
--     start     billing re-checked, members noted    -> state 'purging'
--               (a live plan holds it instead       -> state 'held')
--     photos    storage objects                      -> storage_deleted_at
--     data      purge_account_data(), one transaction -> data_deleted_at
--     sign-ins  Auth admin API, member by member     -> sign_ins_deleted_at
--     done      admins told; ids, emails, name gone  -> state 'done'
--   Afterwards only the account's id, the dates and the attempt count remain.
--
-- Leaving a team
--   leave_team() removes the caller's own membership. An administrator can
--   leave only while another administrator stays. accept_invitation() now lets
--   someone with no membership join a team again, as the Team tab promises.

create table public.account_deletions (
  id uuid primary key default gen_random_uuid(),
  -- No foreign key: this record outlives the account it describes.
  account_id uuid not null,
  state text not null default 'scheduled'
    check (state in ('scheduled', 'held', 'purging', 'done', 'canceled')),
  requested_by uuid,
  requested_at timestamptz not null default now(),
  scheduled_for timestamptz not null,
  canceled_at timestamptz,
  held_reason text check (held_reason in ('plan_active', 'billing_unchecked')),
  billing_checked_at timestamptz,
  started_at timestamptz,
  -- Kept only while the purge runs, for the sign-in step and the last email.
  member_ids uuid[],
  notify_emails text[],
  account_name text,
  storage_deleted_at timestamptz,
  data_deleted_at timestamptz,
  sign_ins_deleted_at timestamptz,
  completed_at timestamptz,
  attempts integer not null default 0,
  last_error text,
  lease_until timestamptz
);
create unique index account_deletions_one_open on public.account_deletions (account_id)
  where state in ('scheduled', 'held', 'purging');
alter table public.account_deletions enable row level security;
revoke all on public.account_deletions from public, anon, authenticated;
grant select, insert, update on public.account_deletions to service_role;

-- Staff of an account being deleted belong to no account as far as row-level
-- security is concerned. Administrators keep access so they can keep it.
create or replace function public.get_current_account_id()
returns uuid
language sql
security definer
set search_path = public
as $$
  select u.account_id from public.users u
  where u.id = auth.uid()
    and (u.role = 'admin' or not exists (
      select 1 from public.account_deletions d
      where d.account_id = u.account_id and d.state in ('scheduled', 'held', 'purging')));
$$;

-- Their own row stays readable, so the app can still tell them what's going on.
create policy "Members can view their own row" on public.users
  for select to authenticated using (id = auth.uid());

-- For the banner (admins) and the closing notice (staff). Null when nothing is
-- scheduled.
create or replace function public.my_account_deletion()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('state', d.state, 'scheduled_for', d.scheduled_for, 'held_reason', d.held_reason)
  from public.users u
  join public.account_deletions d on d.account_id = u.account_id
  where u.id = auth.uid() and d.state in ('scheduled', 'held', 'purging');
$$;

-- "Keep my account". Too late once the purge has started.
create or replace function public.cancel_account_deletion()
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_account uuid;
  v_role text;
  v_state text;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select account_id, role into v_account, v_role from public.users where id = auth.uid();
  if v_account is null or v_role is distinct from 'admin' then
    raise exception 'not_admin';
  end if;
  select state into v_state from public.account_deletions
    where account_id = v_account and state in ('scheduled', 'held', 'purging') for update;
  if not found then
    return false;
  end if;
  if v_state = 'purging' then
    raise exception 'deletion_in_progress';
  end if;
  update public.account_deletions
    set state = 'canceled', canceled_at = now(), requested_by = null, lease_until = null
    where account_id = v_account and state in ('scheduled', 'held');
  return true;
end;
$$;

-- Removes the caller's own membership; the account and its data stay.
create or replace function public.leave_team()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_account uuid;
  v_role text;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select account_id, role into v_account, v_role from public.users where id = auth.uid() for update;
  if v_account is null then
    raise exception 'not_a_member';
  end if;
  -- Lock the team's administrators, so two of them can't leave at once and
  -- each count the other.
  perform 1 from public.users where account_id = v_account and role = 'admin' for update;
  if v_role = 'admin' and not exists (
    select 1 from public.users where account_id = v_account and role = 'admin' and id <> auth.uid()
  ) then
    raise exception 'last_admin';
  end if;
  delete from public.digest_settings where user_id = auth.uid() and account_id = v_account;
  delete from public.users where id = auth.uid();
end;
$$;

-- The plan states that still bill, or could. Deleting waits until none applies.
-- (Listed inline below; Postgres has no shared constants.)
--   active, trialing, past_due, unpaid, incomplete

-- Called by delete-account once the typed name, password and billing check
-- out. Service role only.
create or replace function public.schedule_account_deletion(p_account_id uuid, p_actor_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status text;
  d record;
begin
  select subscription_status into v_status from public.accounts where id = p_account_id for update;
  if not found or not exists (
    select 1 from public.users where id = p_actor_id and account_id = p_account_id and role = 'admin'
  ) then
    raise exception 'not_admin';
  end if;
  if coalesce(v_status, 'inactive') in ('active', 'trialing', 'past_due', 'unpaid', 'incomplete') then
    raise exception 'plan_active';
  end if;
  select id, scheduled_for into d from public.account_deletions
    where account_id = p_account_id and state in ('scheduled', 'held', 'purging');
  if found then
    return jsonb_build_object('id', d.id, 'scheduled_for', d.scheduled_for, 'already', true);
  end if;
  insert into public.account_deletions (account_id, requested_by, scheduled_for)
    values (p_account_id, p_actor_id, now() + interval '14 days')
    returning id, scheduled_for into d;
  return jsonb_build_object('id', d.id, 'scheduled_for', d.scheduled_for, 'already', false);
end;
$$;

-- The cron run's work: purges to resume, and deletions that are due. A ten
-- minute lease keeps two overlapping runs off the same account.
create or replace function public.claim_account_deletions(p_limit integer default 5)
returns setof public.account_deletions
language sql
security invoker
set search_path = ''
as $$
  update public.account_deletions d
    set lease_until = now() + interval '10 minutes'
  where d.id in (
    select x.id from public.account_deletions x
    where (x.state = 'purging' or (x.state in ('scheduled', 'held') and x.scheduled_for <= now()))
      and (x.lease_until is null or x.lease_until < now())
    order by x.scheduled_for
    limit greatest(p_limit, 0)
    for update skip locked)
  returning d.*;
$$;

-- p_billing is what delete-account found at Stripe: 'clear', 'live' or
-- 'unknown'. Anything but clear, or a live plan here, holds the deletion until
-- a later run finds it clear (or an admin keeps the account).
create or replace function public.start_account_purge(p_id uuid, p_billing text)
returns public.account_deletions
language plpgsql
security invoker
set search_path = ''
as $$
declare
  d public.account_deletions;
  v_status text;
  v_live boolean;
begin
  select * into d from public.account_deletions where id = p_id for update;
  if not found then
    raise exception 'deletion_not_found';
  end if;
  if d.state = 'purging' then
    return d;
  end if;
  if d.state not in ('scheduled', 'held') or d.scheduled_for > now() then
    raise exception 'deletion_not_due';
  end if;
  select subscription_status into v_status from public.accounts where id = d.account_id for update;
  v_live := coalesce(v_status, 'inactive') in ('active', 'trialing', 'past_due', 'unpaid', 'incomplete');
  if v_live or p_billing is distinct from 'clear' then
    update public.account_deletions
      set state = 'held',
          held_reason = case when v_live or p_billing = 'live' then 'plan_active' else 'billing_unchecked' end,
          lease_until = null
      where id = p_id
      returning * into d;
    return d;
  end if;
  update public.account_deletions
    set state = 'purging', held_reason = null, started_at = now(), billing_checked_at = now(),
        member_ids = (select coalesce(array_agg(u.id order by u.id), '{}') from public.users u
                       where u.account_id = d.account_id),
        notify_emails = (select coalesce(array_agg(distinct u.email), '{}') from public.users u
                          where u.account_id = d.account_id and u.role = 'admin' and u.email is not null),
        account_name = (select a.name from public.accounts a where a.id = d.account_id)
    where id = p_id
    returning * into d;
  return d;
end;
$$;

-- Every row the account owns, in one transaction: all of it goes or none does.
-- Returns false when an earlier run already did it.
create or replace function public.purge_account_data(p_id uuid)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  d public.account_deletions;
  v_status text;
begin
  select * into d from public.account_deletions where id = p_id for update;
  if not found or d.state <> 'purging' or d.billing_checked_at is null then
    raise exception 'deletion_not_started';
  end if;
  if d.data_deleted_at is not null then
    return false;
  end if;
  select subscription_status into v_status from public.accounts where id = d.account_id for update;
  if found then
    if coalesce(v_status, 'inactive') in ('active', 'trialing', 'past_due', 'unpaid', 'incomplete') then
      raise exception 'plan_active';
    end if;
    delete from public.billing_checkout_attempts where account_id = d.account_id;
    -- Staff first: the last-admin guard refuses an administrator's removal
    -- while anyone else is left on the team.
    delete from public.users where account_id = d.account_id and role is distinct from 'admin';
    delete from public.users where account_id = d.account_id;
    -- Cascades to properties, stays, guests, messages, feedback and the rest.
    delete from public.accounts where id = d.account_id;
  end if;
  update public.account_deletions set data_deleted_at = now() where id = p_id;
  return true;
end;
$$;

-- Accounts with billing history still can't simply be deleted. The one new way
-- through: a self-service deletion whose billing was confirmed clear at Stripe
-- (start_account_purge) and whose plan is still over now.
create or replace function public.guard_account_billing_removal() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if exists (select 1 from public.account_deletions d
             where d.account_id = old.id and d.state = 'purging' and d.billing_checked_at is not null)
     and coalesce(old.subscription_status, 'inactive') not in ('active', 'trialing', 'past_due', 'unpaid', 'incomplete')
     and not exists (select 1 from public.billing_checkout_attempts where account_id = old.id) then
    return old;
  end if;
  if old.stripe_customer_id is not null or old.stripe_subscription_id is not null
     or coalesce(old.subscription_status,'inactive') not in ('inactive','trialing')
     or exists(select 1 from public.billing_checkout_attempts where account_id=old.id) then
    raise exception 'Account has billing history or pending checkout; removal requires review';
  end if;
  return old;
end;
$$;

revoke all on function public.my_account_deletion() from public, anon;
revoke all on function public.cancel_account_deletion() from public, anon;
revoke all on function public.leave_team() from public, anon;
grant execute on function public.my_account_deletion() to authenticated, service_role;
grant execute on function public.cancel_account_deletion() to authenticated, service_role;
grant execute on function public.leave_team() to authenticated, service_role;

revoke all on function public.schedule_account_deletion(uuid, uuid) from public, anon, authenticated;
revoke all on function public.claim_account_deletions(integer) from public, anon, authenticated;
revoke all on function public.start_account_purge(uuid, text) from public, anon, authenticated;
revoke all on function public.purge_account_data(uuid) from public, anon, authenticated;
grant execute on function public.schedule_account_deletion(uuid, uuid) to service_role;
grant execute on function public.claim_account_deletions(integer) to service_role;
grant execute on function public.start_account_purge(uuid, text) to service_role;
grant execute on function public.purge_account_data(uuid) to service_role;

-- message_send_is_due as of 20261209220611_airbnb_bookings_spotted_automatically,
-- with one check added at the top. claim_message_send, select_due_guest_messages
-- and upcoming_guest_messages all ask it, so this stops every guest message,
-- sent by hand or on schedule.

CREATE OR REPLACE FUNCTION public.message_send_is_due(p_order_id uuid, p_phase text, p_at timestamp with time zone DEFAULT now(), p_manual boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v record;
  v_local timestamp;
  v_checkout date;
  v_checkin date;
  v_day date;
  v_hour integer;
  v_arrival timestamp; v_due timestamp; v_next_run timestamp;
begin
  -- An account being deleted sends nothing more to its guests (account_deletions).
  if exists (select 1 from public.orders o join public.account_deletions d on d.account_id=o.account_id
     where o.id=p_order_id and d.state in ('scheduled','held','purging')) then return false; end if;
  select o.status,o.source,o.checkin_date,o.checkout_date,l.timezone,
    l.preferred_send_hour,l.midstay_enabled,l.midstay_day,l.checkin_schedule,l.usual_arrival,l.usual_checkout,o.expected_arrival,o.created_at,
    c.email,o.external_reference
    into v from public.orders o join public.locations l on l.id=o.location_id
    left join public.customers c on c.id=o.customer_id where o.id=p_order_id;
  if not found or v.status is distinct from 'completed' or p_at is null
     or not isfinite(p_at) or p_phase is null or p_phase not in ('initial','reminder','midstay','arrival')
     or v.checkout_date is null or not isfinite(v.checkout_date) then return false; end if;
  -- Airbnb doesn't allow review requests or surveys outside Airbnb.
  -- Also a stay with Airbnb's forwarding email or confirmation code, whatever
  -- source was picked: the guest booked on Airbnb either way.
  if public.stay_looks_like_airbnb(v.source, v.email, v.external_reference) then return false; end if;
  if not exists (select 1 from private.known_timezones z where z.name=coalesce(v.timezone,'UTC')) then
    return false; -- Bad timezone is held; never guess another local sending hour.
  end if;
  v_local := p_at at time zone coalesce(v.timezone,'UTC');
  v_checkout := (v.checkout_date at time zone 'UTC')::date;
  v_hour := coalesce(v.preferred_send_hour,10);
  if v_hour not between 0 and 23 then return false; end if;
  if v.source='reviewsail_test' and (p_manual is not true or p_phase<>'initial') then return false; end if;
  if p_phase in ('arrival','midstay') then
    if exists (select 1 from private.stay_issues i join public.guest_feedback f on f.id=i.feedback_id
       join public.review_requests r on r.id=f.request_id where r.order_id=p_order_id) then return false; end if;
    if p_phase='arrival' and v.checkin_schedule is null then return false; end if;
    if v.checkin_schedule is not null then
      v_checkin := (v.checkin_date at time zone 'UTC')::date;
      if v.midstay_enabled is false or v_checkin is null or v_local::date >= v_checkout
        or (v.created_at at time zone coalesce(v.timezone,'UTC'))::date > v_checkin then return false; end if;
      v_arrival := v_checkin + coalesce(v.expected_arrival,v.usual_arrival) + interval '2 hours';
      -- The worker runs at the top of each UTC hour. An arrival whose
      -- first eligible run falls in quiet hours rolls forward to the morning.
      v_next_run := v_arrival + make_interval(mins => (60 - extract(minute from
        ((v_arrival at time zone coalesce(v.timezone,'UTC')) at time zone 'UTC'))::int) % 60);
      if v_arrival::time >= time '20:00' or v_next_run::time >= time '20:00' then v_arrival := (v_arrival::date + 1) + time '09:00';
      elsif v_arrival::time < time '09:00' then v_arrival := v_arrival::date + time '09:00'; end if;
      if p_phase='arrival' then
        if v.checkin_schedule='day2' then return false; end if;
        v_due := v_arrival;
      else
        if v.checkin_schedule='arrival' or (v.checkin_schedule='both' and v_arrival::date>v_checkin) then return false; end if;
        v_due := (v_checkin+1) + time '12:00';
      end if;
      return v_local::date=v_due::date and v_local>=v_due and v_local::time<time '20:00';
    end if;
  end if;
  if p_phase in ('initial','reminder') then
    if v_local::date < v_checkout or v_local::date > v_checkout+14 then return false; end if;
    if p_manual is true and p_phase='initial' then return true; end if;
    -- The first message goes on checkout day, 3 hours after the usual checkout
    -- time, between 09:00 and 20:00. Too late for that, it waits for the next
    -- day's sending hours. The second message never goes on checkout day.
    if v_local::date = v_checkout then
      return p_phase='initial' and v.usual_checkout < time '17:00'
        and v_local::time >= greatest(time '09:00', v.usual_checkout + interval '3 hours')
        and v_local::time < time '20:00';
    end if;
  else
    if v.midstay_enabled=false or v.checkin_date is null or not isfinite(v.checkin_date)
       or coalesce(v.midstay_day,2) not between 2 and 7 then return false; end if;
    v_checkin := (v.checkin_date at time zone 'UTC')::date;
    v_day := v_checkin + (coalesce(v.midstay_day,2)-1);
    -- At most one calendar day late, and never on/after departure day.
    if v_local::date < v_day or v_local::date > v_day+1 or v_local::date >= v_checkout then return false; end if;
  end if;
  -- Local wall-clock window; a skipped spring-forward hour catches up, and a
  -- repeated fall-back hour is safe because Step 3's attempt key never resets.
  return v_local >= v_local::date + make_interval(hours=>v_hour)
     and v_local < v_local::date + make_interval(hours=>least(v_hour+4,24));
end;
$function$;

-- accept_invitation as of 20261211182941_team_invites_need_plan, changed in one
-- place: someone with no membership (they left, or were removed) can join a
-- team again. Before, they were told the invite was invalid.
CREATE OR REPLACE FUNCTION public.accept_invitation(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_invitation   public.invitations%ROWTYPE;
  v_user_id      uuid := auth.uid();
  v_user_email   text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_old_account  uuid;
  v_member_count integer;
  v_data_count   integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  SELECT * INTO v_invitation
  FROM public.invitations
  WHERE token = p_token
    AND status = 'pending'
    AND expires_at > now()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'invite_invalid';
  END IF;

  -- A leaked link is useless to anyone but the addressee.
  IF lower(v_invitation.email) <> v_user_email THEN
    RAISE EXCEPTION 'invite_email_mismatch';
  END IF;

  -- Joining a team needs the inviting account's plan or free trial.
  IF NOT EXISTS (
    SELECT 1 FROM public.accounts
    WHERE id = v_invitation.account_id
      AND subscription_status IN ('active', 'trialing')
  ) THEN
    RAISE EXCEPTION 'invite_plan_inactive';
  END IF;

  SELECT account_id INTO v_old_account FROM public.users WHERE id = v_user_id;

  -- Someone who left a team, or was removed from one, has a sign-in but no
  -- membership. Joining gives them one; there is no old account to empty.
  IF v_old_account IS NULL THEN
    INSERT INTO public.users (id, account_id, role, email)
      VALUES (v_user_id, v_invitation.account_id, v_invitation.role, v_user_email);
    UPDATE public.invitations
      SET status = 'accepted', accepted_at = now()
      WHERE id = v_invitation.id;
    RETURN jsonb_build_object('account_id', v_invitation.account_id, 'role', v_invitation.role);
  END IF;

  -- Already a member of the inviting account; just settle the invitation.
  IF v_old_account = v_invitation.account_id THEN
    UPDATE public.invitations
      SET status = 'accepted', accepted_at = now()
      WHERE id = v_invitation.id;
    RETURN jsonb_build_object('account_id', v_invitation.account_id, 'role', v_invitation.role);
  END IF;

  SELECT count(*) INTO v_member_count
  FROM public.users WHERE account_id = v_old_account;

  -- Locations are not a signal: the signup trigger always creates one. Guests
  -- are. orders is scoped through locations, not account_id.
  SELECT (SELECT count(*) FROM public.customers WHERE account_id = v_old_account)
       + (SELECT count(*) FROM public.orders o
            JOIN public.locations l ON l.id = o.location_id
           WHERE l.account_id = v_old_account)
    INTO v_data_count;

  -- Their existing account holds real guests, or other people. Re-pointing them
  -- would orphan all of it, so refuse and let the UI explain.
  IF v_member_count > 1 OR v_data_count > 0 THEN
    RAISE EXCEPTION 'invite_account_has_data';
  END IF;

  UPDATE public.users
    SET account_id = v_invitation.account_id,
        role       = v_invitation.role
    WHERE id = v_user_id;

  -- Safe by the guard above: nothing but the signup trigger's default location
  -- and template, which cascade.
  DELETE FROM public.accounts WHERE id = v_old_account;

  UPDATE public.invitations
    SET status = 'accepted', accepted_at = now()
    WHERE id = v_invitation.id;

  RETURN jsonb_build_object('account_id', v_invitation.account_id, 'role', v_invitation.role);
END;
$$;

-- Hourly, twenty past: purge deletions that are due, and resume any that
-- stopped partway. delete-account checks the cron secret.
select cron.schedule('invoke-account-deletions', '20 * * * *', $cron$
  select net.http_post(
    url     := 'https://vqjzscdlfhgzzqhmkchw.supabase.co/functions/v1/delete-account',
    body    := '{"action":"purge"}'::jsonb,
    params  := '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', private.cron_auth_header()
    ),
    timeout_milliseconds := 60000
  );
$cron$);
