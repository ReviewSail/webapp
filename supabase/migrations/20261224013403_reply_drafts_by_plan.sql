-- Review reply drafts follow the plan, as guest emails do.
--   No plan: none. Free trial: 20 in 24 hours. Paid: 50, as before.
--   Free trials share half of what ReviewSail writes in a day, so they can never
--   use up what paying hosts need.
--   Nobody gets more than 6 in a minute.
-- Apply after deploying the functions that word the new answers.

alter table private.overall_limits
  -- The part of reply_drafts_per_day that free trials may use together.
  add column trial_reply_drafts_per_day integer not null default 150 check (trial_reply_drafts_per_day >= 0);

create or replace function public.take_daily_allowance(p_account_id uuid, p_kind text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_limit integer := case p_kind
    when 'invite' then 10
    when 'reply_draft' then 50
    when 'app_feedback' then 20
  end;
  v_status text;
  v_used integer;
  v_overall integer;
begin
  if p_account_id is null or v_limit is null then
    raise exception 'Unknown allowance' using errcode = '22023';
  end if;
  if p_kind = 'reply_draft' then
    select a.subscription_status into v_status from public.accounts a where a.id = p_account_id;
    if v_status is null or v_status not in ('active', 'trialing') then
      return jsonb_build_object('allowed', false, 'limit', 0, 'reason', 'needs_plan');
    end if;
    if v_status = 'trialing' then v_limit := 20; end if;
  end if;
  -- Two requests at once must not both take the last one.
  perform pg_advisory_xact_lock(hashtextextended(p_account_id::text || p_kind, 7914));
  perform pg_advisory_xact_lock(hashtextextended('all-' || p_kind, 7914));
  delete from private.account_actions a
    where a.account_id = p_account_id and a.kind = p_kind and a.created_at <= now() - interval '24 hours';
  select count(*) into v_used from private.account_actions a
    where a.account_id = p_account_id and a.kind = p_kind;
  if v_used >= v_limit then
    return jsonb_build_object('allowed', false, 'limit', v_limit);
  end if;
  if p_kind = 'reply_draft' and (select count(*) from private.account_actions a
    where a.account_id = p_account_id and a.kind = p_kind and a.created_at > now() - interval '1 minute') >= 6 then
    return jsonb_build_object('allowed', false, 'limit', v_limit, 'reason', 'too_fast');
  end if;
  select case p_kind when 'invite' then o.invites_per_day when 'reply_draft' then o.reply_drafts_per_day
    else o.app_feedback_per_day end into v_overall from private.overall_limits o;
  select count(*) into v_used from private.account_actions a
    where a.kind = p_kind and a.created_at > now() - interval '24 hours';
  if v_used >= v_overall then
    perform private.tell_overall_limit(case p_kind when 'invite' then 'all_invites_today'
      when 'reply_draft' then 'all_drafts_today' else 'all_notes_today' end);
    return jsonb_build_object('allowed', false, 'limit', v_limit, 'everyone', true);
  end if;
  if v_status = 'trialing' then
    select count(*) into v_used from private.account_actions a join public.accounts c on c.id = a.account_id
      where a.kind = p_kind and a.created_at > now() - interval '24 hours'
        and c.subscription_status is distinct from 'active';
    if v_used >= (select o.trial_reply_drafts_per_day from private.overall_limits o) then
      perform private.tell_overall_limit('all_trial_drafts_today');
      return jsonb_build_object('allowed', false, 'limit', v_limit, 'everyone', true);
    end if;
  end if;
  insert into private.account_actions (account_id, kind) values (p_account_id, p_kind);
  return jsonb_build_object('allowed', true, 'limit', v_limit);
end;
$$;
