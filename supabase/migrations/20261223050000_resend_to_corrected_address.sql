-- "Resend Invite" reaches a guest whose email or phone was corrected.
--
-- The guard kept one record per stay, message and channel, without the address
-- it went to, so an invite sent to a mistyped address could never be sent to
-- the right one. Each record now carries a one-way key of its address. A host's
-- own resend may replace a record made for an address the guest no longer has;
-- the old record moves to private.replaced_send_attempts, so no address gets
-- the invite twice. Automatic sending is unchanged.

alter table public.message_send_attempts add column sent_to text;
comment on column public.message_send_attempts.sent_to is
  'private.contact_key of the address. Null for records older than the column: those are never replaced.';

create table private.replaced_send_attempts (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders(id) on delete cascade,
  phase text not null, channel text not null, sent_to text not null,
  state text not null, provider_id text, reason text, started_at timestamptz not null, finished_at timestamptz,
  destination_country text, segments integer, cost_estimate_usd numeric,
  delivery_status text, delivery_error text,
  replaced_by uuid not null, replaced_at timestamptz not null default now()
);
create index replaced_send_attempts_order_idx on private.replaced_send_attempts (order_id, phase, channel);
create index replaced_send_attempts_replaced_by_idx on private.replaced_send_attempts (replaced_by);
alter table private.replaced_send_attempts enable row level security;
revoke all on private.replaced_send_attempts from public, anon, authenticated;
grant select, insert on private.replaced_send_attempts to service_role;

-- The same email in other capitals, or the same number written another way, is
-- the same address. A hash, so a mistyped address is not kept in readable form.
create function private.contact_key(p_channel text, p_contact text, p_timezone text) returns text
language sql stable set search_path = '' as $$
  select encode(sha256(convert_to(nullif(case p_channel
    when 'email' then lower(btrim(p_contact))
    else coalesce(public.phone_e164(p_contact, p_timezone), regexp_replace(p_contact, '[^0-9]', '', 'g')) end, ''), 'UTF8')), 'hex')
$$;
revoke all on function private.contact_key(text, text, text) from public, anon, authenticated;
grant execute on function private.contact_key(text, text, text) to service_role;

-- claim_message_send as of 20261217054924, with the corrected address.
create or replace function public.claim_message_send(p_order_id uuid, p_request_id uuid, p_phase text, p_channel text, p_claim_token uuid, p_destination text, p_manual boolean default false)
 returns jsonb
 language plpgsql
 set search_path to ''
as $function$
declare
  v_order record;
  v_request record;
  v_location record;
  v_customer record;
  v_attempt record;
  v_event text;
  v_google boolean;
  v_timezone text;
  v_e164 text;
  v_email text;
  v_plan boolean;
  v_reached text;
  v_sent_to text;
  v_corrected text[] := '{}';
  v_resend integer;
begin
  if p_phase not in ('initial','reminder','midstay','arrival') or p_channel not in ('email','sms')
     or p_phase is null or p_channel is null or p_claim_token is null then
    raise exception 'Invalid sending key' using errcode = '22023';
  end if;
  select o.location_id,o.customer_id,o.source,o.midstay_sent into v_order
    from public.orders o where o.id=p_order_id for update;
  if not found then return jsonb_build_object('claimed',false,'reason','not_eligible'); end if;
  select r.status,r.sent_at into v_request from public.review_requests r
    where r.id=p_request_id and r.order_id=p_order_id for update;
  if not found then return jsonb_build_object('claimed',false,'reason','not_eligible'); end if;
  select public.has_review_link(l.google_place_url),l.timezone into v_google,v_timezone
    from public.locations l where l.id=v_order.location_id;
  if not coalesce(v_request.status in ('pending','sent')
      or (p_phase='reminder' and v_google and v_request.status in ('clicked','private_feedback')), false) then
    return jsonb_build_object('claimed',false,'reason','not_eligible');
  end if;
  if not public.message_send_is_due(p_order_id,p_phase,statement_timestamp(),p_manual) then
    return jsonb_build_object('claimed',false,'reason','not_eligible');
  end if;
  select l.account_id,l.enable_email,l.enable_sms,l.checkin_schedule into v_location from public.locations l where l.id=v_order.location_id;
  select c.account_id,c.email,c.phone into v_customer from public.customers c where c.id=v_order.customer_id;
  if v_customer.account_id is distinct from v_location.account_id
     or (v_order.source='reviewsail_test' and (p_manual is not true or p_phase<>'initial')) then
    return jsonb_build_object('claimed',false,'reason','not_eligible');
  end if;
  v_plan := exists (select 1 from public.accounts a where a.id=v_location.account_id
                    and a.subscription_status in ('active','trialing'));
  if not v_plan then
    -- No plan: only the owner's own test email, a few times a day (counted below).
    if not (v_order.source='reviewsail_test' and p_manual is true and p_phase='initial' and p_channel='email'
        and exists (select 1 from public.users u where u.account_id=v_location.account_id
                    and nullif(lower(btrim(u.email)),'') = lower(btrim(p_destination)))) then
      return jsonb_build_object('claimed',false,'reason','not_eligible');
    end if;
  end if;
  -- Check live channel settings and suppression again, after candidate selection.
  if exists (select 1 from public.opt_outs oo
             where lower(btrim(oo.email))=lower(btrim(v_customer.email))) then
    return jsonb_build_object('claimed',false,'reason','not_eligible');
  end if;
  v_e164 := public.phone_e164(v_customer.phone, v_timezone);
  if p_channel='email' then
    if v_location.enable_email=false or nullif(btrim(v_customer.email),'') is null
       or p_destination is distinct from btrim(v_customer.email) then
      return jsonb_build_object('claimed',false,'reason','not_eligible');
    end if;
  else
    if v_location.enable_sms=false or nullif(btrim(v_customer.phone),'') is null
       or p_destination is distinct from btrim(v_customer.phone)
       or not public.can_text_number(v_e164)
       or exists (select 1 from public.opt_outs oo where
         regexp_replace(oo.phone,'[^0-9]','','g') in (regexp_replace(v_customer.phone,'[^0-9]','','g'),
                                                     regexp_replace(coalesce(v_e164,''),'[^0-9]','','g'))) then
      return jsonb_build_object('claimed',false,'reason','not_eligible');
    end if;
  end if;

  v_sent_to := private.contact_key(p_channel,p_destination,v_timezone);
  -- A host who pressed Resend: what went to an email or phone this guest no
  -- longer has does not stand in the way. An unrecorded address does, and so
  -- does a send that may still be under way.
  if p_manual is true and p_phase='initial' then
    select coalesce(array_agg(a.channel),'{}') into v_corrected from public.message_send_attempts a
      where a.order_id=p_order_id and a.phase=p_phase and a.sent_to is not null
        and a.sent_to is distinct from private.contact_key(a.channel,
          case a.channel when 'email' then v_customer.email else v_customer.phone end,v_timezone)
        and not (a.state='started' and a.started_at > statement_timestamp()-interval '10 minutes');
  end if;
  select a.state,a.provider_id,a.delivery_status,a.reason into v_attempt from (
      select m.state,m.provider_id,m.delivery_status,m.reason,m.started_at from public.message_send_attempts m
        where m.order_id=p_order_id and m.phase=p_phase and m.channel=p_channel and m.channel<>all(v_corrected)
      union all
      -- Changed, sent, and changed back: this address has had it.
      select r.state,r.provider_id,r.delivery_status,r.reason,r.started_at from private.replaced_send_attempts r
        where r.order_id=p_order_id and r.phase=p_phase and r.channel=p_channel and r.sent_to=v_sent_to
    ) a order by a.started_at desc limit 1;
  if found then
    -- Skipped earlier because this guest already had this message that day.
    if v_attempt.state='rejected' and v_attempt.reason='same_message_sent_recently' then
      return jsonb_build_object('claimed',false,'reason','duplicate_recent');
    end if;
    -- Accepted, then reported undelivered: the caller may use the other channel.
    if v_attempt.state='accepted' and v_attempt.delivery_status in ('undelivered','failed') then
      return jsonb_build_object('claimed',false,'state',v_attempt.state,'reason','delivery_failed');
    end if;
    return jsonb_build_object('claimed',false,'state',v_attempt.state,
      'providerId',v_attempt.provider_id,'reason',case when v_attempt.state='accepted'
        then 'already_accepted' else 'previous_attempt_requires_review' end);
  end if;
  -- One message, one channel. The other channel may follow only when the first
  -- certainly did not reach the guest. The order lock covers concurrent workers.
  if exists (select 1 from public.message_send_attempts a where a.order_id=p_order_id and a.phase=p_phase
       and a.channel<>p_channel and a.channel<>all(v_corrected) and not (a.state='rejected' or coalesce(a.delivery_status,'') in ('undelivered','failed'))) then
    return jsonb_build_object('claimed',false,'reason','another_channel_attempted');
  end if;
  -- Never resend historical records with no trustworthy per-channel evidence.
  -- Check all requests for the stay, including a recreated/duplicate request.
  v_event := case p_phase when 'initial' then 'sent' when 'reminder' then 'reminder_sent' when 'midstay' then 'midstay_checkin' end;
  if not exists (select 1 from public.message_send_attempts a where a.order_id=p_order_id and a.phase=p_phase)
     and ((p_phase='initial' and exists (select 1 from public.review_requests r
              where r.order_id=p_order_id and (r.sent_at is not null or r.status='sent')))
       or (p_phase='midstay' and v_order.midstay_sent)
       or exists (select 1 from public.message_events e join public.review_requests r on r.id=e.request_id
                  where r.order_id=p_order_id and e.event_type=v_event)) then
    return jsonb_build_object('claimed',false,'reason','historical_send_requires_review');
  end if;
  if p_phase='reminder' and (v_request.sent_at is null
      or exists (select 1 from public.message_events e join public.review_requests r on r.id=e.request_id
                 where r.order_id=p_order_id and e.event_type='clicked')
      or case when v_google
        then coalesce(public.property_day(v_request.sent_at,v_timezone) >= public.property_day(statement_timestamp(),v_timezone), true)
        else v_request.status<>'sent' or v_request.sent_at >= now()-interval '3 days' end) then
    return jsonb_build_object('claimed',false,'reason','not_eligible');
  end if;
  -- The same message never reaches the same guest twice within a day, even for
  -- two stays. Locks per address serialise claims for one guest across stays
  -- (always email before phone, so two claims cannot wait on each other).
  if p_manual is not true then
    v_email := nullif(lower(btrim(v_customer.email)),'');
    if v_email is not null then
      perform pg_advisory_xact_lock(hashtextextended('guest-email:'||v_email,0));
    end if;
    if v_e164 is not null then
      perform pg_advisory_xact_lock(hashtextextended('guest-phone:'||v_e164,0));
    end if;
    if exists (select 1 from public.message_send_attempts a
        join public.orders o2 on o2.id=a.order_id
        join public.locations l2 on l2.id=o2.location_id
        join public.customers c2 on c2.id=o2.customer_id
      where a.order_id<>p_order_id and a.phase=p_phase
        and l2.account_id=v_location.account_id
        and o2.source is distinct from 'reviewsail_test'
        and a.started_at > statement_timestamp()-interval '20 hours'
        and not (a.state='rejected' or coalesce(a.delivery_status,'') in ('undelivered','failed'))
        and ((v_email is not null and lower(btrim(c2.email))=v_email)
          or (v_e164 is not null and public.phone_e164(c2.phone,l2.timezone)=v_e164))) then
      insert into public.message_send_attempts(order_id,request_id,phase,channel,claim_token,state,reason,finished_at,sent_to)
        select p_order_id,p_request_id,p_phase,ch,gen_random_uuid(),'rejected','same_message_sent_recently',statement_timestamp(),
          private.contact_key(ch,case ch when 'email' then v_customer.email else v_customer.phone end,v_timezone)
        from unnest(array['email','sms']) as ch
        on conflict (order_id,phase,channel) do nothing;
      return jsonb_build_object('claimed',false,'reason','duplicate_recent');
    end if;
  end if;
  -- Last, so nothing refused above is counted. A refusal leaves no attempt: an
  -- email over the limit goes when there is room again, if it is still due.
  v_reached := private.count_guest_send(v_location.account_id,p_channel,p_claim_token);
  if v_reached is not null then
    return jsonb_build_object('claimed',false,'detail',v_reached,'reason',
      case when p_channel='sms' then 'channel_disabled' when v_plan then 'send_limit' else 'test_limit' end);
  end if;
  if cardinality(v_corrected)>0 then
    insert into private.replaced_send_attempts(order_id,phase,channel,sent_to,state,provider_id,reason,started_at,finished_at,
        destination_country,segments,cost_estimate_usd,delivery_status,delivery_error,replaced_by)
      select a.order_id,a.phase,a.channel,a.sent_to,a.state,a.provider_id,a.reason,a.started_at,a.finished_at,
        a.destination_country,a.segments,a.cost_estimate_usd,a.delivery_status,a.delivery_error,p_claim_token
      from public.message_send_attempts a
      where a.order_id=p_order_id and a.phase=p_phase and a.channel=any(v_corrected);
    delete from public.message_send_attempts a
      where a.order_id=p_order_id and a.phase=p_phase and a.channel=any(v_corrected);
  end if;
  insert into public.message_send_attempts(order_id,request_id,phase,channel,claim_token,sent_to)
    values(p_order_id,p_request_id,p_phase,p_channel,p_claim_token,v_sent_to)
    on conflict (order_id,phase,channel) do nothing;
  if not found then return jsonb_build_object('claimed',false); end if;
  -- The provider would refuse a second message under the first one's key.
  select count(*)::int into v_resend from private.replaced_send_attempts r
    where r.order_id=p_order_id and r.phase=p_phase and r.channel=p_channel;
  return jsonb_build_object('claimed',true)
    || case when v_resend>0 then jsonb_build_object('resend',v_resend) else '{}'::jsonb end;
end;
$function$;

-- finish_message_send as of 20261129122610. A corrected invite counts as sent
-- now: it shows in the guest's history, and the next message waits its turn.
create or replace function public.finish_message_send(p_order_id uuid, p_phase text, p_channel text, p_claim_token uuid, p_state text, p_provider_id text default null, p_reason text default null)
 returns boolean
 language plpgsql
 set search_path to ''
as $function$
declare
  v_attempt record;
  v_first_acceptance boolean;
  v_event text;
begin
  if p_state is null or p_state not in ('accepted','rejected','unknown')
     or (p_state='accepted' and nullif(btrim(p_provider_id),'') is null) then
    raise exception 'Invalid provider outcome' using errcode = '22023';
  end if;
  -- Same lock ordering as claim; serializes the two channel completions.
  perform 1 from public.orders o where o.id=p_order_id for update;
  if not found then return false; end if;
  select a.claim_token,a.state,a.provider_id,a.request_id into v_attempt from public.message_send_attempts a
    where a.order_id=p_order_id and a.phase=p_phase and a.channel=p_channel for update;
  if not found or v_attempt.claim_token is distinct from p_claim_token then return false; end if;
  if v_attempt.state<>'started' then
    return v_attempt.state=p_state and v_attempt.provider_id is not distinct from p_provider_id;
  end if;
  v_first_acceptance := not exists (select 1 from public.message_send_attempts a
    where a.order_id=p_order_id and a.phase=p_phase and a.state='accepted')
    -- The first message to an email or phone the host corrected.
    or exists (select 1 from private.replaced_send_attempts r where r.replaced_by=p_claim_token);
  update public.message_send_attempts set state=p_state, provider_id=p_provider_id,
    reason=p_reason, finished_at=now()
    where order_id=p_order_id and phase=p_phase and channel=p_channel;
  if p_state='accepted' then
    if p_phase='initial' then
      -- Never undo a guest response/opt-out committed while the HTTP call ran.
      update public.review_requests set status='sent', sent_at=case when v_first_acceptance then now() else coalesce(sent_at,now()) end
        where id=v_attempt.request_id and status in ('pending','sent');
    elsif p_phase='midstay' then
      update public.orders set midstay_sent=true, midstay_sent_at=coalesce(midstay_sent_at,now())
        where id=p_order_id;
    end if;
    if p_phase<>'arrival' and v_first_acceptance and v_attempt.request_id is not null then
      v_event := case p_phase when 'initial' then 'sent' when 'reminder' then 'reminder_sent' when 'midstay' then 'midstay_checkin' end;
      insert into public.message_events(request_id,event_type) values(v_attempt.request_id,v_event);
    end if;
  end if;
  return true;
end;
$function$;
