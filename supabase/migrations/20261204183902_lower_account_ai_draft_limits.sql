begin;

-- Lower the Preview account caps; existing counter rows remain valid.
alter table private.ai_draft_usage
  drop constraint if exists ai_draft_usage_hour_count_check,
  drop constraint if exists ai_draft_usage_day_count_check;
alter table private.ai_draft_usage
  add constraint ai_draft_usage_hour_count_check check (hour_count between 0 and 5),
  add constraint ai_draft_usage_day_count_check check (day_count between 0 and 20);

create or replace function public.claim_ai_draft_v1()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_account_id uuid;
  v_now timestamptz := now();
  v_hour_key timestamptz;
  v_day_key date;
  v_hour_count integer;
  v_day_count integer;
  v_existing_hour_key timestamptz;
  v_existing_day_key date;
  v_retry_after integer;
  v_window text;
begin
  if v_user_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select u.account_id into v_account_id
  from public.users u
  where u.id = v_user_id and u.account_id is not null;

  if v_account_id is null then
    raise exception 'account_not_found' using errcode = '42501';
  end if;

  v_hour_key := date_trunc('hour', v_now at time zone 'UTC') at time zone 'UTC';
  v_day_key := (v_now at time zone 'UTC')::date;

  insert into private.ai_draft_usage as usage (
    account_id, hour_window_start, hour_count, day_window_start, day_count, updated_at
  ) values (
    v_account_id, v_hour_key, 1, v_day_key, 1, v_now
  )
  on conflict (account_id) do update set
    hour_window_start = excluded.hour_window_start,
    hour_count = case
      when usage.hour_window_start <> excluded.hour_window_start then 1
      else usage.hour_count + 1
    end,
    day_window_start = excluded.day_window_start,
    day_count = case
      when usage.day_window_start <> excluded.day_window_start then 1
      else usage.day_count + 1
    end,
    updated_at = excluded.updated_at
  where (usage.hour_window_start <> excluded.hour_window_start or usage.hour_count < 5)
    and (usage.day_window_start <> excluded.day_window_start or usage.day_count < 20)
  returning hour_count, day_count into v_hour_count, v_day_count;

  if found then
    return jsonb_build_object(
      'allowed', true,
      'remaining_this_hour', 5 - v_hour_count,
      'remaining_today', 20 - v_day_count
    );
  end if;

  select u.hour_window_start, u.hour_count, u.day_window_start, u.day_count
    into v_existing_hour_key, v_hour_count, v_existing_day_key, v_day_count
  from private.ai_draft_usage u
  where u.account_id = v_account_id;

  if v_existing_hour_key = v_hour_key and v_hour_count >= 5 then
    v_window := 'hour';
    v_retry_after := greatest(1, ceil(extract(epoch from (v_hour_key + interval '1 hour' - v_now))::numeric)::integer);
  else
    v_window := 'day';
    v_retry_after := greatest(1, ceil(extract(epoch from (((v_day_key + 1)::timestamp at time zone 'UTC') - v_now))::numeric)::integer);
  end if;

  return jsonb_build_object(
    'allowed', false,
    'limit_window', v_window,
    'retry_after_seconds', v_retry_after
  );
end;
$$;

revoke all on function public.claim_ai_draft_v1() from public, anon, authenticated, service_role;
grant execute on function public.claim_ai_draft_v1() to authenticated;
comment on function public.claim_ai_draft_v1() is
  'Atomically reserves one AI draft attempt against shared account limits of 5 per UTC hour and 20 per UTC day.';


commit;
