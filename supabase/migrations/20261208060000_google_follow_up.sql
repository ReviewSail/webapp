-- When guests are asked, and by what. Where a property has a Google link:
--   1. Checkout day, 3 hours after checkout: a private "How was your stay?".
--      The page offers Google to every guest once their note is sent.
--   2. The next morning: one Google reminder to every guest who has not
--      tapped a Google button, whatever they rated or wrote.
-- Google bans asking only happy guests for reviews, so never add a rating or
-- feedback condition here. Without a link the second message stays a private
-- reminder, three days on, to guests who have not responded.
begin;
alter table public.locations add column usual_checkout time not null default '11:00';

create function public.has_review_link(p_url text) returns boolean
language sql immutable security invoker set search_path = '' as $$
  -- Same rule as the guest page: https, with no user name in the address.
  select coalesce(btrim(p_url) ~* '^https://[^/?#@[:space:]]+([/?#]|$)', false);
$$;
revoke all on function public.has_review_link(text) from public, anon, authenticated;
grant execute on function public.has_review_link(text) to service_role;

-- The calendar day at the property; nothing for an unknown time zone, which
-- holds the message rather than guessing (and never raises mid-query).
create function public.property_day(p_at timestamptz, p_timezone text) returns date
language plpgsql stable security invoker set search_path = '' as $$
begin
  if p_at is null or not exists (select 1 from pg_catalog.pg_timezone_names z where z.name=coalesce(p_timezone,'UTC')) then
    return null;
  end if;
  return (p_at at time zone coalesce(p_timezone,'UTC'))::date;
end;
$$;
revoke all on function public.property_day(timestamptz,text) from public, anon, authenticated;
grant execute on function public.property_day(timestamptz,text) to service_role;

-- A guest tapped a Google button. Recorded once, as the "clicked" event the
-- dashboard counts; the guest's own answer (status) is never changed.
create function public.record_google_tap(p_request_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_request_id is null or not exists (select 1 from private.feedback_gate_location('request', p_request_id)) then
    return false;
  end if;
  perform 1 from public.review_requests r where r.id=p_request_id for update;
  if not exists (select 1 from public.message_events e where e.request_id=p_request_id and e.event_type='clicked') then
    insert into public.message_events(request_id,event_type) values (p_request_id,'clicked');
  end if;
  return true;
end;
$$;
revoke all on function public.record_google_tap(uuid) from public;
grant execute on function public.record_google_tap(uuid) to anon, authenticated, service_role;

create or replace function public.message_send_is_due(
  p_order_id uuid, p_phase text, p_at timestamptz default now(), p_manual boolean default false
) returns boolean language plpgsql stable security invoker set search_path = '' as $$
declare
  v record;
  v_local timestamp;
  v_checkout date;
  v_checkin date;
  v_day date;
  v_hour integer;
  v_arrival timestamp; v_due timestamp; v_next_run timestamp;
begin
  select o.status,o.source,o.checkin_date,o.checkout_date,l.timezone,
    l.preferred_send_hour,l.midstay_enabled,l.midstay_day,l.checkin_schedule,l.usual_arrival,l.usual_checkout,o.expected_arrival,o.created_at
    into v from public.orders o join public.locations l on l.id=o.location_id where o.id=p_order_id;
  if not found or v.status is distinct from 'completed' or p_at is null
     or not isfinite(p_at) or p_phase is null or p_phase not in ('initial','reminder','midstay','arrival')
     or v.checkout_date is null or not isfinite(v.checkout_date) then return false; end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names z where z.name=coalesce(v.timezone,'UTC')) then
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
$$;
create or replace function public.select_due_guest_messages(
  p_phase text, p_email_ready boolean, p_sms_ready boolean,
  p_limit integer default 50, p_at timestamptz default now()
) returns table(request_id uuid,order_id uuid) language sql stable security invoker set search_path = '' as $$
  with eligible as (
    select r.id as request_id,o.id as order_id,l.account_id,
      case when p_phase in ('midstay','arrival') then o.checkin_date else o.checkout_date end as stay_date
    from public.review_requests r
    join public.orders o on o.id=r.order_id
    join public.locations l on l.id=o.location_id
    join public.accounts a on a.id=l.account_id and a.subscription_status in ('active','trialing')
    join public.customers c on c.id=o.customer_id and c.account_id=l.account_id
    where o.status='completed' and o.source is distinct from 'reviewsail_test'
      and ((p_phase in ('initial','reminder') and o.checkout_date between p_at-interval '16 days' and p_at+interval '2 days')
        or (p_phase in ('midstay','arrival') and o.checkin_date between p_at-interval '10 days' and p_at+interval '2 days'))
      and ((p_phase='initial' and r.status='pending' and r.sent_at is null)
        or (p_phase='reminder' and case when public.has_review_link(l.google_place_url)
              -- Every guest, whatever they rated or wrote, from the morning after the first message.
              then r.status in ('sent','clicked','private_feedback')
                and public.property_day(r.sent_at,l.timezone) < public.property_day(p_at,l.timezone)
              else r.status='sent' and r.sent_at < p_at-interval '72 hours' end)
        or (p_phase='arrival' and r.status='pending')
        or (p_phase='midstay' and r.status in ('pending','sent') and o.midstay_sent is not true))
      and public.message_send_is_due(o.id,p_phase,p_at,false)
      and not (p_phase in ('arrival','midstay') and l.checkin_schedule is not null and exists (
        select 1 from public.message_send_attempts m where m.order_id=o.id and m.phase=p_phase
      ))
      and not exists (select 1 from public.opt_outs oo where lower(btrim(oo.email))=lower(btrim(c.email)))
      and not exists (
        select 1 from public.message_events e join public.review_requests er on er.id=e.request_id
        where er.order_id=o.id and (e.event_type=case p_phase when 'initial' then 'sent'
          when 'reminder' then 'reminder_sent' when 'midstay' then 'midstay_checkin' end
          -- With a link, "clicked" is a Google tap: they are not reminded.
          or (p_phase='reminder' and e.event_type='clicked'))
      )
      and not (p_phase='initial' and exists (select 1 from public.review_requests sr
        where sr.order_id=o.id and (sr.sent_at is not null or sr.status='sent')))
      and (
        (p_email_ready is true and l.enable_email is distinct from false and nullif(btrim(c.email),'') is not null
          and not exists (select 1 from public.message_send_attempts m where m.order_id=o.id and m.phase=p_phase and m.channel='email'))
        or
        (p_sms_ready is true and l.enable_sms is distinct from false and nullif(btrim(c.phone),'') is not null
          and not exists (select 1 from public.opt_outs oo where regexp_replace(oo.phone,'[^0-9]','','g')=regexp_replace(c.phone,'[^0-9]','','g'))
          and not exists (select 1 from public.message_send_attempts m where m.order_id=o.id and m.phase=p_phase and m.channel='sms'))
      )
  ), one_per_stay as (
    select distinct on (e.order_id) e.request_id,e.order_id,e.account_id,e.stay_date
    from eligible e order by e.order_id,e.request_id
  ), fair as (
    select e.request_id,e.order_id,e.account_id,e.stay_date,
      row_number() over (partition by e.account_id order by e.stay_date,e.order_id) as account_rank
    from one_per_stay e
  )
  select f.request_id,f.order_id from fair f
  order by f.account_rank,f.stay_date,f.account_id,f.order_id
  limit greatest(0,least(coalesce(p_limit,50),50));
$$;
create or replace function public.claim_message_send(
  p_order_id uuid, p_request_id uuid, p_phase text, p_channel text,
  p_claim_token uuid, p_destination text, p_manual boolean default false
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_order record;
  v_request record;
  v_location record;
  v_customer record;
  v_attempt record;
  v_event text;
  v_google boolean;
  v_timezone text;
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
     or not exists (select 1 from public.accounts a where a.id=v_location.account_id
                    and a.subscription_status in ('active','trialing'))
     or (v_order.source='reviewsail_test' and (p_manual is not true or p_phase<>'initial')) then
    return jsonb_build_object('claimed',false,'reason','not_eligible');
  end if;
  -- Check live channel settings and suppression again, after candidate selection.
  if exists (select 1 from public.opt_outs oo
             where lower(btrim(oo.email))=lower(btrim(v_customer.email))) then
    return jsonb_build_object('claimed',false,'reason','not_eligible');
  end if;
  if p_channel='email' then
    if v_location.enable_email=false or nullif(btrim(v_customer.email),'') is null
       or p_destination is distinct from btrim(v_customer.email) then
      return jsonb_build_object('claimed',false,'reason','not_eligible');
    end if;
  else
    if v_location.enable_sms=false or nullif(btrim(v_customer.phone),'') is null
       or p_destination is distinct from btrim(v_customer.phone)
       or exists (select 1 from public.opt_outs oo where
         regexp_replace(oo.phone,'[^0-9]','','g')=regexp_replace(v_customer.phone,'[^0-9]','','g')) then
      return jsonb_build_object('claimed',false,'reason','not_eligible');
    end if;
  end if;

  select a.state,a.provider_id into v_attempt from public.message_send_attempts a
    where a.order_id=p_order_id and a.phase=p_phase and a.channel=p_channel;
  if found then
    return jsonb_build_object('claimed',false,'state',v_attempt.state,
      'providerId',v_attempt.provider_id,'reason',case when v_attempt.state='accepted'
        then 'already_accepted' else 'previous_attempt_requires_review' end);
  end if;
  -- A new check-in has one delivery channel per stay and phase. The order
  -- lock also covers concurrent workers choosing different destinations.
  if p_phase in ('arrival','midstay') and v_location.checkin_schedule is not null
     and exists (select 1 from public.message_send_attempts a where a.order_id=p_order_id and a.phase=p_phase) then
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
  insert into public.message_send_attempts(order_id,request_id,phase,channel,claim_token)
    values(p_order_id,p_request_id,p_phase,p_channel,p_claim_token)
    on conflict (order_id,phase,channel) do nothing;
  return jsonb_build_object('claimed',found);
end;
$$;
commit;
