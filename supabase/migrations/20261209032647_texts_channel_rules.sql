-- Texts: one channel per message, text first where a sender name reaches the
-- phone, email as the backup, and a cost and delivery log per send.
-- The pure rules live in supabase/functions/process-reviews/textRules.ts;
-- phone_e164 and can_text_number below must stay in step with toE164 and
-- TEXT_COUNTRIES there, or selection and sending disagree.

-- 1. Each property's sender name: up to 11 plain letters, digits and spaces.
alter table public.locations add column if not exists sms_sender_name text;
alter table public.locations drop constraint if exists locations_sms_sender_name_format;
alter table public.locations add constraint locations_sms_sender_name_format check (
  sms_sender_name is null or (sms_sender_name ~ '^[A-Za-z0-9 ]{1,11}$'
    and sms_sender_name ~ '[A-Za-z]' and sms_sender_name = btrim(sms_sender_name)));

-- 2. The cost and delivery log, per send (per property through the stay).
alter table public.message_send_attempts
  add column if not exists destination_country text,
  add column if not exists segments integer,
  add column if not exists cost_estimate_usd numeric(10,4),
  add column if not exists delivery_status text,
  add column if not exists delivery_error text,
  add column if not exists delivery_updated_at timestamptz;
create index if not exists message_send_attempts_provider_id_idx
  on public.message_send_attempts (provider_id) where provider_id is not null;

-- 3. A phone number in +<digits> form, or null when it cannot be read for certain.
create or replace function public.phone_e164(p_phone text, p_timezone text)
returns text language plpgsql immutable set search_path to '' as $$
declare
  v_raw text := btrim(coalesce(p_phone, ''));
  v_digits text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_code text; v_trunk boolean; v_intl text;
begin
  if v_raw like '+%' then v_intl := v_digits;
  elsif v_digits like '00%' then v_intl := substr(v_digits, 3);
  else
    select c.code, c.trunk into v_code, v_trunk from (values
      ('Europe/Stockholm','46',true), ('Europe/Helsinki','358',true), ('Europe/Berlin','49',true),
      ('Europe/Amsterdam','31',true), ('Europe/London','44',true), ('Europe/Zurich','41',true),
      ('Europe/Vienna','43',true), ('Europe/Oslo','47',false), ('Europe/Copenhagen','45',false)
    ) as c(tz, code, trunk) where c.tz = p_timezone;
    if v_code is null then return null; end if;
    if v_trunk and v_digits like '0%' and v_digits not like '00%' then v_intl := v_code || substr(v_digits, 2);
    elsif not v_trunk and length(v_digits) = 8 then v_intl := v_code || v_digits;
    else return null; end if;
  end if;
  return case when v_intl ~ '^[1-9][0-9]{7,14}$' then '+' || v_intl end;
end $$;

-- 4. Countries where Twilio delivers from a sender name with no registration
-- ("Yes" on Twilio's Alphanumeric Sender ID list, read 2026-12-08).
create or replace function public.can_text_number(p_e164 text)
returns boolean language sql immutable set search_path to '' as $$
  select coalesce(p_e164 ~ '^\+(46|47|45|358|354|49|31|352|44|39|351|41|48|372|371|370|30|357|356|385|386|421|359|423|377|298|299|81|380|972|40|381)[0-9]', false)
$$;

-- 5. Opt-outs also keep the +<digits> form, so 070… and +4670… match.
create or replace function public.submit_opt_out(p_request_id uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_email text;
  v_phone text;
  v_timezone text;
begin
  select c.email, c.phone, l.timezone
    into v_email, v_phone, v_timezone
  from public.review_requests rr
  join public.orders o    on o.id = rr.order_id
  join public.customers c on c.id = o.customer_id
  join public.locations l on l.id = o.location_id
  where rr.id = p_request_id;

  if not found or (v_email is null and v_phone is null) then
    return;
  end if;

  if v_email is not null then
    insert into public.opt_outs (email) values (v_email)
    on conflict do nothing;
  end if;

  if v_phone is not null then
    insert into public.opt_outs (phone) values (coalesce(public.phone_e164(v_phone, v_timezone), v_phone))
    on conflict do nothing;
  end if;

  update public.review_requests
  set status = 'opted_out'
  where id = p_request_id
    and status in ('pending', 'sent', 'clicked');
end;
$function$;

-- 6. The claim: one channel per stay and message unless the other one failed,
-- texts only to numbers a sender name reaches, phone opt-outs in either form.
CREATE OR REPLACE FUNCTION public.claim_message_send(p_order_id uuid, p_request_id uuid, p_phase text, p_channel text, p_claim_token uuid, p_destination text, p_manual boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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

  select a.state,a.provider_id,a.delivery_status into v_attempt from public.message_send_attempts a
    where a.order_id=p_order_id and a.phase=p_phase and a.channel=p_channel;
  if found then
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
       and a.channel<>p_channel and not (a.state='rejected' or a.delivery_status in ('undelivered','failed'))) then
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
$function$;

-- 7. Selection: texts only to numbers a sender name reaches; a text that failed
-- after acceptance makes the stay due again, for the email backup.
CREATE OR REPLACE FUNCTION public.select_due_guest_messages(p_phase text, p_email_ready boolean, p_sms_ready boolean, p_limit integer DEFAULT 50, p_at timestamp with time zone DEFAULT now())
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
