-- Tell the operator when the hourly guest-message run stops, and when it works
-- again. process-reviews records how each hourly sweep ended; the
-- owner-feedback-alerts worker (every minute) claims at most one email per
-- change of state. Stopped means: the last sweep failed, or none has finished
-- in 75 minutes (it runs on the hour, so one missed run is caught by :15).
--
-- The recipient is data, set outside this public repository:
--   update private.sending_health set alert_email = '<address>';
-- Without one, nothing is sent.

create table private.sending_health (
  singleton boolean primary key default true check (singleton),
  last_success_at timestamptz,
  last_failure_at timestamptz,
  alert_email text,
  reported_state text not null default 'ok' check (reported_state in ('ok', 'stopped')),
  claim_token uuid,
  claim_kind text check (claim_kind in ('stopped', 'recovered')),
  claimed_at timestamptz,
  last_alert_at timestamptz
);
alter table private.sending_health enable row level security;
revoke all on private.sending_health from public, anon, authenticated;

-- Healthy from the moment this ships, so the first email is a real one.
insert into private.sending_health (last_success_at) values (now());

create function public.record_sending_run(p_ok boolean) returns void
language sql security definer set search_path = '' as $$
  update private.sending_health
     set last_success_at = case when p_ok then clock_timestamp() else last_success_at end,
         last_failure_at = case when p_ok then last_failure_at else clock_timestamp() end
   where singleton;
$$;

create function public.claim_sending_health_alert_v1() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r private.sending_health;
  v_state text;
  v_kind text;
  v_token uuid := gen_random_uuid();
begin
  select * into r from private.sending_health where singleton for update;
  if not found or coalesce(trim(r.alert_email), '') = '' then return null; end if;

  v_state := case
    when r.last_success_at is null
      or r.last_success_at < now() - interval '75 minutes'
      or (r.last_failure_at is not null and r.last_failure_at > r.last_success_at)
    then 'stopped' else 'ok' end;
  if v_state = r.reported_state then return null; end if;

  -- One attempt every 5 minutes at most: covers a worker that died mid-send
  -- and a provider that keeps refusing.
  if r.claimed_at is not null and r.claimed_at > now() - interval '5 minutes' then return null; end if;

  v_kind := case v_state when 'stopped' then 'stopped' else 'recovered' end;
  update private.sending_health
     set claim_token = v_token, claim_kind = v_kind, claimed_at = now()
   where singleton;
  return jsonb_build_object(
    'token', v_token, 'email', trim(r.alert_email), 'kind', v_kind,
    'since', to_char(r.last_success_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'));
end;
$$;

create function public.finish_sending_health_alert_v1(p_token uuid, p_sent boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update private.sending_health
     set reported_state = case when p_sent
                               then case claim_kind when 'stopped' then 'stopped' else 'ok' end
                               else reported_state end,
         last_alert_at = case when p_sent then now() else last_alert_at end,
         claim_token = null, claim_kind = null
   where singleton and claim_token = p_token;
  return found;
end;
$$;

revoke all on function public.record_sending_run(boolean),
  public.claim_sending_health_alert_v1(),
  public.finish_sending_health_alert_v1(uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.record_sending_run(boolean),
  public.claim_sending_health_alert_v1(),
  public.finish_sending_health_alert_v1(uuid, boolean)
  to service_role;
