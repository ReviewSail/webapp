-- The Overview's "Coming up" list. It asks the sending selector itself, once
-- per hourly run over the next days, so the list cannot promise a message the
-- sender would not send, or miss one it would.

-- 0. The timezone checks in property_day and message_send_is_due read
--    pg_timezone_names, which lists every zone file on each call (about 16 ms). The same names, kept in
--    a table, answer in microseconds; the rule itself is unchanged.
create table if not exists private.known_timezones (name text primary key);
insert into private.known_timezones (name) select name from pg_catalog.pg_timezone_names on conflict do nothing;
revoke all on private.known_timezones from public, anon, authenticated;
grant select on private.known_timezones to service_role;

CREATE OR REPLACE FUNCTION public.property_day(p_at timestamp with time zone, p_timezone text)
 RETURNS date
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  if p_at is null or not exists (select 1 from private.known_timezones z where z.name=coalesce(p_timezone,'UTC')) then
    return null;
  end if;
  return (p_at at time zone coalesce(p_timezone,'UTC'))::date;
end;
$function$;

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
  select o.status,o.source,o.checkin_date,o.checkout_date,l.timezone,
    l.preferred_send_hour,l.midstay_enabled,l.midstay_day,l.checkin_schedule,l.usual_arrival,l.usual_checkout,o.expected_arrival,o.created_at
    into v from public.orders o join public.locations l on l.id=o.location_id where o.id=p_order_id;
  if not found or v.status is distinct from 'completed' or p_at is null
     or not isfinite(p_at) or p_phase is null or p_phase not in ('initial','reminder','midstay','arrival')
     or v.checkout_date is null or not isfinite(v.checkout_date) then return false; end if;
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

-- 1. The selector can be limited to one property. Sending passes no property
--    and behaves exactly as before.
drop function if exists public.select_due_guest_messages(text, boolean, boolean, integer, timestamp with time zone);

CREATE FUNCTION public.select_due_guest_messages(p_phase text, p_email_ready boolean, p_sms_ready boolean, p_limit integer DEFAULT 50, p_at timestamp with time zone DEFAULT now(), p_location_id uuid DEFAULT NULL)
 RETURNS TABLE(request_id uuid, order_id uuid)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with eligible as (
    select r.id as request_id,o.id as order_id,l.account_id,
      case when p_phase in ('midstay','arrival') then o.checkin_date else o.checkout_date end as stay_date,
      exists (select 1 from public.message_send_attempts m where m.order_id=o.id and m.phase=p_phase
        and m.channel='sms' and m.state='accepted' and m.delivery_status in ('undelivered','failed')) as text_failed,
      public.phone_e164(c.phone,l.timezone) as e164,
      c.email, c.phone, l.enable_email, l.enable_sms, l.checkin_schedule, r.status, r.sent_at,
      o.midstay_sent, l.google_place_url, l.timezone
    from public.review_requests r
    join public.orders o on o.id=r.order_id
    join public.locations l on l.id=o.location_id
    join public.accounts a on a.id=l.account_id and a.subscription_status in ('active','trialing')
    join public.customers c on c.id=o.customer_id and c.account_id=l.account_id
    where o.status='completed' and o.source is distinct from 'reviewsail_test'
      and (p_location_id is null or l.id=p_location_id)
      and ((p_phase in ('initial','reminder') and o.checkout_date between p_at-interval '16 days' and p_at+interval '2 days')
        or (p_phase in ('midstay','arrival') and o.checkin_date between p_at-interval '10 days' and p_at+interval '2 days'))
      and public.message_send_is_due(o.id,p_phase,p_at,false)
      and not exists (select 1 from public.opt_outs oo where lower(btrim(oo.email))=lower(btrim(c.email)))
  ), due as (
    select e.* from eligible e
    where ((p_phase='initial' and ((e.status='pending' and e.sent_at is null) or (e.status='sent' and e.text_failed)))
        or (p_phase='reminder' and case when public.has_review_link(e.google_place_url)
              -- Every guest, whatever they rated or wrote, from the morning after the first message.
              then e.status in ('sent','clicked','private_feedback')
                and public.property_day(e.sent_at,e.timezone) < public.property_day(p_at,e.timezone)
              else e.status='sent' and e.sent_at < p_at-interval '72 hours' end)
        or (p_phase='arrival' and e.status='pending')
        or (p_phase='midstay' and e.status in ('pending','sent') and (e.midstay_sent is not true or e.text_failed)))
      -- One channel per message: nothing more once one may have reached the guest.
      and not exists (select 1 from public.message_send_attempts m where m.order_id=e.order_id and m.phase=p_phase
        and not (m.state='rejected' or m.delivery_status in ('undelivered','failed')))
      and (e.text_failed or not exists (
        select 1 from public.message_events ev join public.review_requests er on er.id=ev.request_id
        where er.order_id=e.order_id and (ev.event_type=case p_phase when 'initial' then 'sent'
          when 'reminder' then 'reminder_sent' when 'midstay' then 'midstay_checkin' end
          -- With a link, "clicked" is a Google tap: they are not reminded.
          or (p_phase='reminder' and ev.event_type='clicked'))
      ))
      and (e.text_failed or not (p_phase='initial' and exists (select 1 from public.review_requests sr
        where sr.order_id=e.order_id and (sr.sent_at is not null or sr.status='sent'))))
      and (
        (p_email_ready is true and e.enable_email is distinct from false and nullif(btrim(e.email),'') is not null
          and not exists (select 1 from public.message_send_attempts m where m.order_id=e.order_id and m.phase=p_phase and m.channel='email'))
        or
        (p_sms_ready is true and e.enable_sms is distinct from false and public.can_text_number(e.e164)
          and not exists (select 1 from public.opt_outs oo where regexp_replace(oo.phone,'[^0-9]','','g')
            in (regexp_replace(e.phone,'[^0-9]','','g'), regexp_replace(e.e164,'[^0-9]','','g')))
          and not exists (select 1 from public.message_send_attempts m where m.order_id=e.order_id and m.phase=p_phase and m.channel='sms'))
      )
  ), one_per_stay as (
    select distinct on (d.order_id) d.request_id,d.order_id,d.account_id,d.stay_date
    from due d order by d.order_id,d.request_id
  ), fair as (
    select f.request_id,f.order_id,f.account_id,f.stay_date,
      row_number() over (partition by f.account_id order by f.stay_date,f.order_id) as account_rank
    from one_per_stay f
  )
  select f.request_id,f.order_id from fair f
  order by f.account_rank,f.stay_date,f.account_id,f.order_id
  limit greatest(0,least(coalesce(p_limit,50),50));
$function$;

revoke all on function public.select_due_guest_messages(text, boolean, boolean, integer, timestamp with time zone, uuid) from public, anon, authenticated;
grant execute on function public.select_due_guest_messages(text, boolean, boolean, integer, timestamp with time zone, uuid) to service_role;

-- 2. What goes out to one property's guests in the next p_hours, by hourly run.
--    Email is assumed ready and texts are not: a text-only guest is left out
--    rather than promised a text that may never go. Signed-in members of the
--    property's account only; it returns stays and times, never contact details.
create or replace function public.upcoming_guest_messages(p_location_id uuid, p_hours integer default 72)
returns table(order_id uuid, kind text, due_at timestamptz)
language plpgsql stable security definer set search_path to ''
as $$
declare
  v_timezone text;
  v_hour integer;
begin
  select l.timezone, coalesce(l.preferred_send_hour, 10) into v_timezone, v_hour
  from public.locations l
  where l.id = p_location_id and l.account_id = public.get_current_account_id();
  -- Not this account's property, or a timezone sending would hold anyway.
  if not found or not exists (select 1 from private.known_timezones z where z.name = coalesce(v_timezone, 'UTC')) then
    return;
  end if;
  return query
  with runs as (
    -- process-reviews runs at the top of every UTC hour. Only the hours
    -- message_send_is_due can allow are asked about: 09:00-20:00 local, and
    -- the property's four sending hours.
    select g.at
    from generate_series(date_trunc('hour', now()) + interval '1 hour',
                         date_trunc('hour', now()) + make_interval(hours => least(greatest(coalesce(p_hours, 72), 1), 168)),
                         interval '1 hour') as g(at)
    cross join lateral (select extract(hour from g.at at time zone coalesce(v_timezone, 'UTC'))::int as local_hour) h
    where h.local_hour between 9 and 19 or (h.local_hour >= v_hour and h.local_hour < least(v_hour + 4, 24))
  ), due_runs as (
    -- Cheap checks first; the full selector (planned afresh on each call) is
    -- asked only about runs where some stay could still get this message.
    -- Each check here is one the selector also makes, so nothing is skipped.
    select distinct ph.phase, r.at
    from runs r
    cross join (values ('initial'), ('reminder'), ('arrival'), ('midstay')) as ph(phase)
    join public.orders o on o.location_id = p_location_id and o.status = 'completed'
      and o.source is distinct from 'reviewsail_test'
      and ((ph.phase in ('initial', 'reminder') and o.checkout_date between r.at - interval '16 days' and r.at + interval '2 days')
        or (ph.phase in ('midstay', 'arrival') and o.checkin_date between r.at - interval '10 days' and r.at + interval '2 days'))
    where not exists (select 1 from public.message_send_attempts m where m.order_id = o.id and m.phase = ph.phase
            and not (m.state = 'rejected' or m.delivery_status in ('undelivered', 'failed')))
      and public.message_send_is_due(o.id, ph.phase, r.at, false)
  ), hits as (
    select d.order_id, dr.phase, min(dr.at) as at
    from due_runs dr
    cross join lateral public.select_due_guest_messages(dr.phase, true, false, 50, dr.at, p_location_id) d
    group by d.order_id, dr.phase
  )
  select h.order_id,
    case h.phase
      when 'initial' then 'initial'
      when 'reminder' then case when public.has_review_link(l.google_place_url) then 'google' else 'reminder' end
      when 'arrival' then 'arrival'
      else case when l.checkin_schedule is not null then 'first_night' else 'midstay' end
    end,
    h.at
  from hits h
  join public.orders o on o.id = h.order_id
  join public.locations l on l.id = o.location_id
  order by h.at, h.order_id;
end $$;

revoke all on function public.upcoming_guest_messages(uuid, integer) from public, anon;
grant execute on function public.upcoming_guest_messages(uuid, integer) to authenticated;
