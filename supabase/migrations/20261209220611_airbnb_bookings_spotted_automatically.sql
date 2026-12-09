-- Airbnb stays are never messaged (20261209210955). A host can pick the wrong
-- source, or an upload can carry none, so a stay also counts as Airbnb when
-- the guest's email is Airbnb's forwarding address (…@guest.airbnb.com) or
-- the booking reference is an Airbnb confirmation code (HM and eight letters
-- or digits). The app uses the same rule: src/lib/airbnb.ts, looksLikeAirbnb.
--
-- 1. The rule itself.
-- 2. Saving such a stay stores it as Airbnb, so the app shows it as one.
-- 3. A guest whose email changes to an Airbnb one has their stays marked too.
-- 4. message_send_is_due asks the rule, so nothing is sent even if 2 and 3
--    were bypassed. The rest of it is the live definition, unchanged.

CREATE OR REPLACE FUNCTION public.stay_looks_like_airbnb(p_source text, p_email text, p_reference text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select lower(btrim(coalesce(p_source, ''))) = 'airbnb'
    or lower(btrim(coalesce(p_email, ''))) ~ '@([^@[:space:]]+\.)?airbnb\.com$'
    or btrim(coalesce(p_reference, '')) ~* '^HM[A-Z0-9]{8}$'
$function$;

CREATE OR REPLACE FUNCTION private.mark_airbnb_stay()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.source is distinct from 'airbnb' and new.source is distinct from 'reviewsail_test'
     and public.stay_looks_like_airbnb(new.source,
       (select c.email from public.customers c where c.id = new.customer_id), new.external_reference) then
    new.source := 'airbnb';
  end if;
  return new;
end
$function$;

DROP TRIGGER IF EXISTS mark_airbnb_stay_before_write ON public.orders;
CREATE TRIGGER mark_airbnb_stay_before_write
  BEFORE INSERT OR UPDATE OF source, external_reference, customer_id ON public.orders
  FOR EACH ROW EXECUTE FUNCTION private.mark_airbnb_stay();

CREATE OR REPLACE FUNCTION private.mark_airbnb_stays_for_guest()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if public.stay_looks_like_airbnb(null, new.email, null) then
    update public.orders o set source = 'airbnb'
     where o.customer_id = new.id and o.source is distinct from 'airbnb' and o.source is distinct from 'reviewsail_test';
  end if;
  return null;
end
$function$;

DROP TRIGGER IF EXISTS mark_airbnb_stays_after_email ON public.customers;
CREATE TRIGGER mark_airbnb_stays_after_email
  AFTER UPDATE OF email ON public.customers
  FOR EACH ROW WHEN (new.email IS DISTINCT FROM old.email)
  EXECUTE FUNCTION private.mark_airbnb_stays_for_guest();

REVOKE ALL ON FUNCTION private.mark_airbnb_stay() FROM PUBLIC;
REVOKE ALL ON FUNCTION private.mark_airbnb_stays_for_guest() FROM PUBLIC;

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
    l.preferred_send_hour,l.midstay_enabled,l.midstay_day,l.checkin_schedule,l.usual_arrival,l.usual_checkout,o.expected_arrival,o.created_at,
    c.email,o.external_reference
    into v from public.orders o join public.locations l on l.id=o.location_id
    left join public.customers c on c.id=o.customer_id where o.id=p_order_id;
  if not found or v.status is distinct from 'completed' or p_at is null
     or not isfinite(p_at) or p_phase is null or p_phase not in ('initial','reminder','midstay','arrival')
     or v.checkout_date is null or not isfinite(v.checkout_date) then return false; end if;
  -- Airbnb doesn't allow review requests or surveys outside Airbnb.
  -- Also a stay with Airbnb's forwarding email or confirmation code, whatever
  -- source was picked: the guest booked on Airbnb either way.
  if public.stay_looks_like_airbnb(v.source, v.email, v.external_reference) then return false; end if;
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
