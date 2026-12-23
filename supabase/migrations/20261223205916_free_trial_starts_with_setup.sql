-- The free trial starts by itself when a host finishes setting up their first
-- property. It used to need a button and a Stripe page of its own, although
-- signing up had already promised it.
--
--   * 14 days, once per account. accounts.trial_ends_at records it and is never
--     cleared, so nothing can start a second one.
--   * Stripe isn't involved until the host adds a card. Checkout then gets the
--     days that are left (prepare_billing_checkout).
--   * Without a card the account becomes 'canceled' when the trial ends: sending
--     stops, and everything in the account stays.
--
-- Accounts that already exist don't change. One that finished setup without a
-- trial can start it in Settings > Billing (start_free_trial).
begin;

alter table public.accounts add column trial_ends_at timestamptz;
comment on column public.accounts.trial_ends_at is
  'End of the one free trial this account gets. Null until it starts; never cleared.';

-- True when it started the trial, false when this account can't have one.
create function private.begin_free_trial(p_account_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.accounts a
    set subscription_status = 'trialing',
        trial_ends_at = now() + interval '14 days',
        current_period_end = now() + interval '14 days',
        cancel_at_period_end = false
    where a.id = p_account_id
      and coalesce(a.subscription_status, 'inactive') = 'inactive'
      and a.trial_ends_at is null
      and a.stripe_subscription_id is null
      and not exists (select 1 from public.account_deletions d
                      where d.account_id = a.id and d.state in ('scheduled', 'held', 'purging'));
  return found;
end;
$$;

create function private.start_trial_after_setup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.begin_free_trial(new.account_id);
  return null;
end;
$$;

-- When setup is finished, not on later saves. Airbnb guests get no messages, so
-- a property with no others waits until its host adds another booking site.
create trigger start_trial_after_setup
  after update of onboarding_complete, booking_sites on public.locations
  for each row
  when (new.onboarding_complete is true
    and new.booking_sites is distinct from array['airbnb']::text[]
    and (old.onboarding_complete is not true or old.booking_sites = array['airbnb']::text[]))
  execute function private.start_trial_after_setup();

-- For Settings > Billing. True when the trial is on, false when it was used up.
create function public.start_free_trial()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account uuid;
begin
  select u.account_id into v_account from public.users u
    where u.id = auth.uid() and u.role = 'admin';
  if v_account is null then
    raise exception 'not_admin';
  end if;
  if not exists (select 1 from public.locations l
                 where l.account_id = v_account and l.onboarding_complete) then
    raise exception 'setup_unfinished';
  end if;
  return private.begin_free_trial(v_account)
    or exists (select 1 from public.accounts a where a.id = v_account and a.subscription_status = 'trialing');
end;
$$;

-- A trial with a Stripe subscription has a card, so Stripe carries it on.
create function private.end_free_trials()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ended integer;
begin
  update public.accounts
    set subscription_status = 'canceled'
    where subscription_status = 'trialing' and stripe_subscription_id is null and trial_ends_at <= now();
  get diagnostics v_ended = row_count;
  return v_ended;
end;
$$;

revoke all on function private.begin_free_trial(uuid) from public, anon, authenticated;
revoke all on function private.start_trial_after_setup() from public, anon, authenticated;
revoke all on function private.end_free_trials() from public, anon, authenticated;
revoke all on function public.start_free_trial() from public, anon;
grant execute on function public.start_free_trial() to authenticated;

-- A minute before each run that sends guest messages (invoke-process-reviews).
select cron.schedule('end-free-trials', '6,36 * * * *', 'select private.end_free_trials()');

-- prepare_billing_checkout as of 20260914020911, with two more answers:
-- trial_used, and trial_days, what is left of the trial in whole days, rounded
-- up. Both are counted from the attempt's own start: Stripe must be asked for
-- exactly the same thing if the same attempt is tried again.
create or replace function public.prepare_billing_checkout(
  p_account_id uuid,p_actor_id uuid,p_email text,p_app_url text,p_expired_operation uuid default null
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare a record; c record;
begin
  select id,name,stripe_customer_id,stripe_subscription_id,subscription_status,trial_ends_at into a
    from public.accounts where id=p_account_id for update;
  if not found or not exists (select 1 from public.users where id=p_actor_id
    and account_id=p_account_id and role='admin') then raise exception 'Checkout not authorized'; end if;
  if coalesce(a.subscription_status,'inactive') not in ('inactive','canceled','trialing')
    or (a.subscription_status='trialing' and a.stripe_subscription_id is not null) then
    return jsonb_build_object('blocked',true);
  end if;
  select operation_id,created_at,customer_id,session_id,request_snapshot into c
    from public.billing_checkout_attempts where account_id=p_account_id;
  -- Only the server may attest that Stripe returned status=expired for the
  -- exact stored session. A timer alone must never recycle an unknown attempt.
  if found and c.operation_id=p_expired_operation and c.session_id is not null then
    update public.billing_checkout_attempts set operation_id=gen_random_uuid(),created_at=now(),
      customer_id=a.stripe_customer_id,session_id=null,
      request_snapshot=jsonb_build_object('name',a.name,'email',p_email,'app_url',p_app_url)
      where account_id=p_account_id;
  elsif not found then
    insert into public.billing_checkout_attempts(account_id,customer_id,request_snapshot)
      values(p_account_id,a.stripe_customer_id,jsonb_build_object('name',a.name,'email',p_email,'app_url',p_app_url));
  end if;
  select operation_id,created_at,customer_id,session_id,request_snapshot into c
    from public.billing_checkout_attempts where account_id=p_account_id;
  return jsonb_build_object('operation_id',c.operation_id,'created_at',c.created_at,
    'customer_id',c.customer_id,'session_id',c.session_id,'snapshot',c.request_snapshot,
    'subscription_id',a.stripe_subscription_id,
    'trial_used',a.trial_ends_at is not null,
    'trial_days',coalesce(least(14,greatest(0,ceil(extract(epoch from a.trial_ends_at-c.created_at)/86400))),0)::integer);
end;
$$;

-- schedule_account_deletion as of 20261212134957. A free trial without a card
-- bills nothing, so it no longer stands in the way. It has always ended by the
-- time the deletion is due: both last 14 days, and the trial started first.
create or replace function public.schedule_account_deletion(p_account_id uuid, p_actor_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status text;
  v_subscription text;
  d record;
begin
  select subscription_status, stripe_subscription_id into v_status, v_subscription
    from public.accounts where id = p_account_id for update;
  if not found or not exists (
    select 1 from public.users where id = p_actor_id and account_id = p_account_id and role = 'admin'
  ) then
    raise exception 'not_admin';
  end if;
  if coalesce(v_status, 'inactive') in ('active', 'trialing', 'past_due', 'unpaid', 'incomplete')
     and not (v_status = 'trialing' and v_subscription is null) then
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

-- guard_account_billing_removal as of 20261212134957. An account that is
-- 'canceled' because its free trial ended has no billing history either.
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
     or (coalesce(old.subscription_status,'inactive') not in ('inactive','trialing')
         and not (old.subscription_status='canceled' and old.trial_ends_at is not null))
     or exists(select 1 from public.billing_checkout_attempts where account_id=old.id) then
    raise exception 'Account has billing history or pending checkout; removal requires review';
  end if;
  return old;
end;
$$;

commit;
