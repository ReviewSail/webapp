-- Two kinds of limit that the per-account ones do not cover.
--   1. What all of ReviewSail may send and spend in a day, whoever asks for it.
--      The email plan stops at 100 a day and loses what comes after; a limit
--      below that makes guests' emails wait instead.
--   2. How many ratings and problems one property, and one network, can add
--      through the property's poster.
-- Apply before deploying the functions that word the new answers.
begin;

-- 1. All of ReviewSail ------------------------------------------------------------

-- One row. Raise a limit with an update, for example after a bigger email plan.
-- 90 emails of the 100 a day; sign-in emails and alerts use the rest.
create table private.overall_limits (
  singleton boolean primary key default true check (singleton),
  guest_emails_per_day integer not null default 60 check (guest_emails_per_day >= 0),
  -- The part of those that accounts without a paid plan may use together.
  trial_emails_per_day integer not null default 25 check (trial_emails_per_day >= 0),
  texts_per_day integer not null default 100 check (texts_per_day >= 0),
  texts_per_month integer not null default 500 check (texts_per_month >= 0),
  invites_per_day integer not null default 15 check (invites_per_day >= 0),
  app_feedback_per_day integer not null default 15 check (app_feedback_per_day >= 0),
  reply_drafts_per_day integer not null default 300 check (reply_drafts_per_day >= 0)
);
insert into private.overall_limits default values;
alter table private.overall_limits enable row level security;
revoke all on private.overall_limits from public, anon, authenticated, service_role;

create index guest_sends_recent on private.guest_sends (channel, claimed_at);
create index account_actions_recent_all on private.account_actions (kind, created_at);

-- Which of ReviewSail's own limits stops one more on this channel, or null.
create function private.overall_limit_reached(p_paid boolean, p_channel text) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when p_channel = 'email' and (select count(*) from private.guest_sends s
      where s.channel = 'email' and s.claimed_at > now() - interval '24 hours') >= o.guest_emails_per_day then 'all_emails_today'
    when p_channel = 'email' and not p_paid and (select count(*) from private.guest_sends s join public.accounts a on a.id = s.account_id
      where s.channel = 'email' and s.claimed_at > now() - interval '24 hours'
        and a.subscription_status is distinct from 'active') >= o.trial_emails_per_day then 'all_trial_emails_today'
    when p_channel = 'sms' and (select count(*) from private.guest_sends s
      where s.channel = 'sms' and s.claimed_at > now() - interval '30 days') >= o.texts_per_month then 'all_texts_month'
    when p_channel = 'sms' and (select count(*) from private.guest_sends s
      where s.channel = 'sms' and s.claimed_at > now() - interval '24 hours') >= o.texts_per_day then 'all_texts_today'
  end
  from private.overall_limits o;
$$;

-- As before, then ReviewSail's own limits. The account's come first: those the
-- host can be told about and do something about.
create or replace function private.send_limit_reached(p_account_id uuid, p_channel text) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when p_channel = 'email' and l.emails_today >= l.emails_per_day then 'emails_today'
    when p_channel = 'sms' and a.subscription_status is distinct from 'active' then 'texts_need_paid_plan'
    when p_channel = 'sms' and l.texts_this_month >= l.texts_per_month then 'texts_month'
    when p_channel = 'sms' and l.texts_today >= l.texts_per_day then 'texts_today'
    else private.overall_limit_reached(a.subscription_status is not distinct from 'active', p_channel)
  end
  from public.accounts a cross join lateral private.sending_limits(a.id) l
  where a.id = p_account_id;
$$;

-- A notice about ReviewSail itself belongs to no account: one row per limit.
alter table private.operator_notices alter column account_id drop not null;

create function private.tell_overall_limit(p_limit text) returns void
language sql volatile security definer set search_path = '' as $$
  insert into private.operator_notices as n (kind, detail) values ('limit_reached', p_limit)
  on conflict (kind, account_id, location_id, detail) do update
    set state = 'waiting', attempts = 0, claimed_at = null
    where n.state = 'sent'
      and n.last_sent_at < now() - case when n.detail = 'all_texts_month' then interval '7 days' else interval '24 hours' end;
$$;

-- Takes one send from the account's limits and ReviewSail's, or says why not.
-- The locks make two sends claimed at the same moment count one after the
-- other. They are always the last ones claim_message_send takes, in this order.
create or replace function private.count_guest_send(p_account_id uuid, p_channel text, p_claim_token uuid) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_reached text;
  v_full text;
begin
  perform pg_advisory_xact_lock(hashtextextended('account-sends:' || p_account_id, 0));
  perform pg_advisory_xact_lock(hashtextextended('all-sends', 0));
  v_reached := private.send_limit_reached(p_account_id, p_channel);
  if v_reached is null then
    delete from private.guest_sends where account_id = p_account_id and claimed_at < now() - interval '31 days';
    insert into private.guest_sends (claim_token, account_id, channel) values (p_claim_token, p_account_id, p_channel);
    -- Told when the last one is taken: after that nothing is due, so nothing asks.
    v_full := private.overall_limit_reached(
      (select a.subscription_status is not distinct from 'active' from public.accounts a where a.id = p_account_id), p_channel);
  elsif v_reached like 'all\_%' then
    v_full := v_reached;
  elsif v_reached <> 'texts_need_paid_plan'
      and exists (select 1 from public.accounts a where a.id = p_account_id and a.subscription_status in ('active', 'trialing')) then
    insert into private.operator_notices as n (kind, account_id, detail) values ('limit_reached', p_account_id, v_reached)
    on conflict (kind, account_id, location_id, detail) do update
      set state = 'waiting', attempts = 0, claimed_at = null
      where n.state = 'sent'
        and n.last_sent_at < now() - case when n.detail = 'texts_month' then interval '7 days' else interval '24 hours' end;
  end if;
  if v_full is not null then perform private.tell_overall_limit(v_full); end if;
  return v_reached;
end;
$$;

-- As before, with notices about ReviewSail itself first and always.
create or replace function public.claim_operator_notice_v1() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  n private.operator_notices;
  v_email text;
  v_token uuid := gen_random_uuid();
begin
  select nullif(btrim(h.alert_email), '') into v_email from private.sending_health h where h.singleton;
  if v_email is null then return null; end if;
  select w.* into n from private.operator_notices w
    left join public.accounts a on a.id = w.account_id
    left join public.locations l on l.id = w.location_id
    left join public.sender_approvals s on s.location_id = w.location_id
    where w.state = 'waiting'
      -- A limit of ReviewSail's own is always told; many accounts' notices can't crowd it out.
      and (w.account_id is null or (select count(*) from private.operator_notices d
        where d.last_sent_at > now() - interval '24 hours') < 30)
      -- Again after 5 minutes when an email failed, and less often after five failures.
      and (w.claimed_at is null or w.claimed_at < now() - case when w.attempts < 5 then interval '5 minutes' else interval '6 hours' end)
      and (w.last_sent_at is null or w.last_sent_at < now() - interval '1 hour')
      and (select count(*) from private.operator_notices d
        where d.account_id = w.account_id and d.last_sent_at > now() - interval '24 hours') < 5
      and case w.kind
        when 'sender_name' then a.subscription_status = 'active' and s.state = 'waiting'
        when 'same_review_link' then private.review_link_key(l.google_place_url) = w.detail
          and exists (select 1 from public.locations o where o.account_id <> w.account_id
            and private.review_link_key(o.google_place_url) = w.detail)
        else true end
    order by w.account_id is null desc, w.kind = 'sender_name' desc, w.created_at
    limit 1 for update of w skip locked;
  if not found then return null; end if;
  update private.operator_notices set claim_token = v_token, claimed_at = now(), attempts = attempts + 1 where id = n.id;

  return (select jsonb_strip_nulls(jsonb_build_object(
      'token', v_token, 'email', v_email, 'kind', n.kind,
      -- The same for every attempt at one notice, and new when it is asked again.
      'key', md5(concat_ws('/', n.id, n.last_sent_at, case when n.kind = 'sender_name' then s.requested_at end)),
      'hostEmail', private.host_email(a.id), 'accountId', a.id,
      'property', l.name, 'locationId', l.id,
      'sender', case when n.kind = 'sender_name' then s.sender_name end,
      'limit', case when n.kind = 'limit_reached' then n.detail end,
      'others', case when n.kind = 'same_review_link' then (
        select jsonb_agg(jsonb_build_object('property', o.name, 'hostEmail', private.host_email(o.account_id)) order by o.name)
        from (select o.name, o.account_id from public.locations o where o.account_id <> n.account_id
          and private.review_link_key(o.google_place_url) = n.detail order by o.name limit 5) o) end))
    from (select n.account_id as id) a
    left join public.locations l on l.id = n.location_id
    left join public.sender_approvals s on s.location_id = n.location_id);
end;
$$;

-- As before, with a limit for everyone together.
create or replace function public.take_daily_allowance(p_account_id uuid, p_kind text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_limit integer := case p_kind
    when 'invite' then 10
    when 'reply_draft' then 50
    when 'app_feedback' then 20
  end;
  v_used integer;
  v_overall integer;
begin
  if p_account_id is null or v_limit is null then
    raise exception 'Unknown allowance' using errcode = '22023';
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
  select case p_kind when 'invite' then o.invites_per_day when 'reply_draft' then o.reply_drafts_per_day
    else o.app_feedback_per_day end into v_overall from private.overall_limits o;
  select count(*) into v_used from private.account_actions a
    where a.kind = p_kind and a.created_at > now() - interval '24 hours';
  if v_used >= v_overall then
    perform private.tell_overall_limit(case p_kind when 'invite' then 'all_invites_today'
      when 'reply_draft' then 'all_drafts_today' else 'all_notes_today' end);
    return jsonb_build_object('allowed', false, 'limit', v_limit, 'everyone', true);
  end if;
  insert into private.account_actions (account_id, kind) values (p_account_id, p_kind);
  return jsonb_build_object('allowed', true, 'limit', v_limit);
end;
$$;

-- 2. Ratings from a property's poster -----------------------------------------------

-- Where a rating came from, for 24 hours, as a code that can't be read back and
-- differs per property. Never the address itself.
create table private.feedback_senders (
  id bigint generated always as identity primary key,
  location_id uuid not null references public.locations(id) on delete cascade,
  network bytea not null,
  problem boolean not null,
  created_at timestamptz not null default now()
);
create index feedback_senders_recent on private.feedback_senders (location_id, network, created_at);
create table private.feedback_sender_key (
  singleton boolean primary key default true check (singleton),
  key uuid not null default gen_random_uuid()
);
insert into private.feedback_sender_key default values;
alter table private.feedback_senders enable row level security;
alter table private.feedback_sender_key enable row level security;
revoke all on private.feedback_senders, private.feedback_sender_key from public, anon, authenticated, service_role;

-- The code for this request's network, or null when it is not known. Cloudflare
-- sets this header itself; the others a caller can write. One home has a whole
-- /64 of IPv6 addresses, so that counts as one network.
create function private.caller_network(p_location_id uuid) returns bytea
language plpgsql stable security definer set search_path = '' as $$
declare
  v_address inet;
begin
  v_address := (nullif(current_setting('request.headers', true), '')::jsonb ->> 'cf-connecting-ip')::inet;
  if v_address is null then return null; end if;
  if family(v_address) = 6 then v_address := network(set_masklen(v_address, 64)); end if;
  return (select sha256(convert_to(concat_ws('/', k.key, p_location_id, v_address), 'UTF8')) from private.feedback_sender_key k);
exception when data_exception then
  return null;
end;
$$;

-- As of 20261209211016, with new limits in place of 200 and 15 an hour.
CREATE OR REPLACE FUNCTION private.save_feedback_or_issue(p_mode text, p_target_id uuid, p_submission_id uuid, p_star_rating integer, p_feedback_text text, p_guest_name text, p_guest_email text, p_issue boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '5s'
AS $function$
declare
  v_text text := nullif(btrim(p_feedback_text), '');
  v_name text := nullif(btrim(p_guest_name), '');
  v_email text := nullif(lower(btrim(p_guest_email)), '');
  v_hash bytea;
  v_receipt private.feedback_submission_receipts%rowtype;
  v_location record;
  v_kind text;
  v_customer uuid; v_order uuid; v_request uuid; v_feedback uuid;
  v_total integer; v_last_hour integer;
  v_network bytea; v_network_total integer;
begin
  if p_mode is null or p_mode not in ('request', 'property') or p_target_id is null or p_submission_id is null
    or (p_star_rating is not null and p_star_rating not between 1 and 5)
    or (p_star_rating is null and v_text is null)
    or char_length(p_feedback_text) > 4000 or char_length(p_guest_name) > 200 or char_length(p_guest_email) > 320
    or (v_email is not null and v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') then
    return jsonb_build_object('status', 'invalid');
  end if;
  if p_issue and v_text is null then
    return jsonb_build_object('status','invalid');
  end if;
  -- Never kept from the property help page (see above).
  if p_issue and p_mode = 'property' then v_email := null; end if;
  v_hash := sha256(convert_to(jsonb_build_array(p_star_rating, v_text, v_name, v_email)::text, 'UTF8'));
  if p_issue then v_hash := sha256(v_hash || convert_to('stay-issue','UTF8')); end if;
  perform pg_advisory_xact_lock(hashtextextended(p_submission_id::text, 8121));
  select r.submission_id, r.target_mode, r.target_id, r.location_id, r.payload_hash, r.feedback_id, r.created_at
    into v_receipt from private.feedback_submission_receipts r where r.submission_id = p_submission_id;
  if found then
    if v_receipt.target_mode = p_mode and v_receipt.target_id = p_target_id and v_receipt.payload_hash = v_hash then
      return jsonb_build_object('status', 'duplicate', 'submission_id', p_submission_id);
    end if;
    return jsonb_build_object('status', 'conflict');
  end if;

  select l.location_id, l.account_id into v_location from private.feedback_gate_location(p_mode, p_target_id) l;
  if not found then return jsonb_build_object('status', 'unavailable'); end if;
  -- All guest submissions to a property share a short transaction lock, making
  -- count-before-insert caps atomic among these writers, not browser guesses.
  perform pg_advisory_xact_lock(hashtextextended(v_location.location_id::text, 8122));
  if p_mode = 'request' then
    -- Serialize with cancellation/status updates and recheck eligibility.
    perform o.id from public.orders o join public.review_requests rr on rr.order_id = o.id
      where rr.id = p_target_id for update of o;
    perform rr.id from public.review_requests rr where rr.id = p_target_id for update;
  end if;
  select l.location_id, l.account_id into v_location from private.feedback_gate_location(p_mode, p_target_id) l;
  if not found then return jsonb_build_object('status', 'unavailable'); end if;
  v_kind := case when p_star_rating is null then 'recovery' when p_star_rating <= 3 then 'complaint' else 'rating' end;
  if p_mode = 'property' then
    -- For 24 hours: 40 ratings and 20 problems a property, and 20 and 8 of them
    -- from one network. Counted apart, so ratings never keep a problem out.
    select count(*) into v_total from public.guest_feedback gf join public.review_requests rr on rr.id = gf.request_id
      where gf.location_id = v_location.location_id and rr.origin = 'qr' and gf.created_at > now() - interval '24 hours'
        and (gf.kind <> 'rating') = (v_kind <> 'rating');
    if v_total >= (case when v_kind = 'rating' then 40 else 20 end) then
      return jsonb_build_object('status', 'rate_limited');
    end if;
    delete from private.feedback_senders where id in (select s.id from private.feedback_senders s
      where s.created_at <= now() - interval '24 hours' for update skip locked);
    v_network := private.caller_network(v_location.location_id);
    if v_network is not null then
      select count(*) into v_network_total from private.feedback_senders s
        where s.location_id = v_location.location_id and s.network = v_network and s.problem = (v_kind <> 'rating')
          and s.created_at > now() - interval '24 hours';
      if v_network_total >= (case when v_kind = 'rating' then 20 else 8 end) then
        return jsonb_build_object('status', 'rate_limited');
      end if;
      insert into private.feedback_senders(location_id, network, problem)
        values (v_location.location_id, v_network, v_kind <> 'rating');
    end if;
    insert into public.customers(account_id, first_name, last_name, email)
      values (v_location.account_id, coalesce(split_part(v_name, ' ', 1), 'Guest'),
        coalesce(btrim(substr(v_name, length(split_part(v_name, ' ', 1)) + 1)), ''), v_email) returning id into v_customer;
    insert into public.orders(location_id, customer_id, checkout_date, status)
      values (v_location.location_id, v_customer, now(), 'completed') returning id into v_order;
    insert into public.review_requests(order_id, status, origin)
      values (v_order, 'private_feedback', 'qr') returning id into v_request;
  else
    v_request := p_target_id;
    select count(*) filter (where gf.created_at > now() - interval '1 hour'), count(*) into v_last_hour, v_total
      from public.guest_feedback gf where gf.request_id = v_request and gf.created_at > now() - interval '24 hours';
    if v_last_hour >= 5 or v_total >= 10 then return jsonb_build_object('status', 'rate_limited'); end if;
  end if;
  -- EGRESS-COST: low — one atomic mutation and one small acknowledgement.
  insert into public.guest_feedback(request_id, location_id, kind, star_rating, feedback_text, guest_name, guest_email)
    values (v_request, v_location.location_id, v_kind, p_star_rating, v_text, v_name, v_email) returning id into v_feedback;
  -- An in-stay issue leaves the separate post-checkout review invitation eligible.
  if p_issue then
    insert into private.stay_issues(feedback_id) values(v_feedback);
  else
    update public.review_requests set status = 'private_feedback' where id = v_request;
  end if;
  insert into private.feedback_submission_receipts(submission_id, target_mode, target_id, location_id, payload_hash, feedback_id)
    values (p_submission_id, p_mode, p_target_id, v_location.location_id, v_hash, v_feedback);
  return jsonb_build_object('status', 'accepted', 'submission_id', p_submission_id);
end;
$function$;

revoke all on function private.overall_limit_reached(boolean, text), private.tell_overall_limit(text), private.caller_network(uuid)
  from public, anon, authenticated, service_role;

commit;
