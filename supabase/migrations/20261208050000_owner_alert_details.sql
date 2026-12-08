begin;

-- The alert email can now say what kind of note arrived, its star rating and
-- whether the guest left an address. It still carries none of the guest's words,
-- name or address. Otherwise this is the previous claim function unchanged.
create or replace function owner_alert_api.claim(p_state text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_job record; v_email text; v_property text;
begin
  if p_state is null or p_state not in ('ready','disabled','configuration_missing') then raise exception 'Invalid worker state'; end if;
  insert into owner_alert_api.worker_health(singleton,checked_at,state) values(true,now(),p_state)
    on conflict(singleton) do update set checked_at=excluded.checked_at,state=excluded.state;
  -- Never reclaim a started job: a lost provider/DB response is ambiguous.
  update owner_alert_api.jobs set status='uncertain',reason='worker_interrupted',finished_at=now()
    where status='processing' and started_at<now()-interval '5 minutes';
  if p_state<>'ready' then return null; end if;
  -- The health-row upsert serializes this global spacing check across workers.
  if exists(select 1 from owner_alert_api.jobs where started_at>now()-interval '1 second') then return null; end if;
  -- One locked job per call; concurrent workers cannot claim the same row.
  select j.id,j.feedback_id,j.recipient_id,j.account_id,j.created_at into v_job
    from owner_alert_api.jobs j where j.status='queued' order by j.created_at,j.id
    for update skip locked limit 1;
  if not found then return null; end if;
  -- Serialize per-recipient rate accounting, even with concurrent workers.
  perform pg_advisory_xact_lock(hashtextextended(v_job.recipient_id::text,7911));
  select a.email,left(coalesce(nullif(btrim(l.name),''),'Your property'),200) into v_email,v_property
    from owner_alert_api.preferences p
    join public.users u on u.id=p.user_id and u.role='admin' and u.account_id=p.account_id
    join auth.users a on a.id=u.id and a.email_confirmed_at is not null and nullif(a.email,'') is not null
    join public.guest_feedback f on f.id=v_job.feedback_id
    join public.locations l on l.id=f.location_id and l.account_id=p.account_id
    where p.user_id=v_job.recipient_id and p.account_id=v_job.account_id and p.enabled;
  if v_email is null then
    update owner_alert_api.jobs set status='cancelled',reason='recipient_ineligible',finished_at=now() where id=v_job.id;
    return jsonb_build_object('skipped',true);
  end if;
  if v_job.created_at<now()-interval '24 hours' then
    update owner_alert_api.jobs set status='failed',reason='expired',finished_at=now() where id=v_job.id;
    return jsonb_build_object('skipped',true);
  end if;
  if (select count(*) from owner_alert_api.jobs where recipient_id=v_job.recipient_id and started_at>now()-interval '24 hours')>=50 then
    update owner_alert_api.jobs set status='failed',reason='daily_limit',finished_at=now() where id=v_job.id;
    return jsonb_build_object('skipped',true);
  end if;
  update owner_alert_api.jobs set status='processing',started_at=now(),claim_token=gen_random_uuid() where id=v_job.id;
  return (select jsonb_build_object('id',j.id,'token',j.claim_token,'email',v_email,'property',v_property,'issueId',(select i.feedback_id from private.stay_issues i where i.feedback_id=j.feedback_id),
      'kind',f.kind,'rating',f.star_rating,'canReply',nullif(btrim(f.guest_email),'') is not null)
    from owner_alert_api.jobs j join public.guest_feedback f on f.id=j.feedback_id where j.id=v_job.id);
end;
$$;

commit;
