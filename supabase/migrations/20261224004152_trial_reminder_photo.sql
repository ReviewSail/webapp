-- The trial reminder shows the host's own property picture when there is one.
-- claim_trial_reminder_v1 as of 20261223212025, with one more answer: photo.
--
-- owner-feedback-alerts ignores it until its next deploy, so apply this first.
begin;

create or replace function public.claim_trial_reminder_v1() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  c record;
  v_token uuid := gen_random_uuid();
  v_properties integer;
  v_property text;
  v_timezone text;
  v_photo text;
begin
  select a.id as account_id, a.trial_ends_at, u.id as user_id, s.email into c
    from public.accounts a
    join public.users u on u.account_id = a.id and u.role = 'admin'
    -- Only an address its owner has confirmed.
    join auth.users s on s.id = u.id and s.email_confirmed_at is not null and nullif(s.email, '') is not null
    left join private.trial_reminders r on r.account_id = a.id and r.user_id = u.id
    where a.subscription_status = 'trialing'
      and a.stripe_subscription_id is null
      and not a.cancel_at_period_end
      and a.trial_ends_at > now() and a.trial_ends_at <= now() + interval '3 days'
      and not exists (select 1 from public.account_deletions d
        where d.account_id = a.id and d.state in ('scheduled', 'held', 'purging'))
      and r.sent_at is null
      -- Again after 5 minutes when it failed, and less often after five failures.
      -- Eight tries fit in the 24 hours the provider remembers an email's key.
      and coalesce(r.attempts, 0) < 8
      and (r.claimed_at is null or r.claimed_at < now() - case when r.attempts < 5 then interval '5 minutes' else interval '6 hours' end)
    order by a.trial_ends_at, u.id
    limit 1;
  if not found then return null; end if;

  -- The same conditions again: another run may have taken it just now.
  insert into private.trial_reminders as r (account_id, user_id, attempts, claim_token, claimed_at)
    values (c.account_id, c.user_id, 1, v_token, now())
    on conflict (account_id, user_id) do update
      set attempts = r.attempts + 1, claim_token = v_token, claimed_at = now()
      where r.sent_at is null and r.attempts < 8
        and r.claimed_at < now() - case when r.attempts < 5 then interval '5 minutes' else interval '6 hours' end;
  if not found then return null; end if;

  select count(*), min(l.name) into v_properties, v_property from public.locations l where l.account_id = c.account_id;
  -- The day it ends where the host's first property is.
  select l.timezone into v_timezone from public.locations l
    join private.known_timezones z on z.name = l.timezone
    where l.account_id = c.account_id order by l.created_at, l.id limit 1;

  -- The picture the host saved: of the first property that has one.
  select l.photo_path into v_photo from public.locations l
    where l.account_id = c.account_id and l.photo_path is not null order by l.created_at, l.id limit 1;

  return jsonb_strip_nulls(jsonb_build_object(
    'token', v_token, 'email', c.email,
    -- The same for every try, so a try that did arrive is not sent again.
    'key', md5(concat_ws('/', c.account_id, c.user_id)),
    'endsOn', to_char(c.trial_ends_at at time zone coalesce(v_timezone, 'UTC'), 'YYYY-MM-DD'),
    'photo', v_photo,
    'property', case when v_properties = 1 then nullif(btrim(v_property), '') end));
end;
$$;

commit;
