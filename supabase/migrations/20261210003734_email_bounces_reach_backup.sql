-- A bounced email gets the same second chance as an undelivered text.
--
-- resend-status records an email bounce the way twilio-status records an
-- undelivered text: delivery_status 'undelivered' or 'failed' on the attempt.
-- claim_message_send already reads that on either channel (reason
-- delivery_failed, and the other channel may claim). Only the hourly selector
-- looked at texts alone, so a stay whose email bounced was never picked again
-- for the text. Now a failed delivery on either channel makes the stay due
-- again, under every other rule as before.
--
-- Also: an attempt still in progress has no delivery status yet, and the
-- one-channel check read that NULL as "did not reach the guest", the same slip
-- 20261209135553 fixed in claim_message_send. The claim refused such stays, but
-- they took a place in the batch of 50; now they are not selected.
--
-- Built on the definition live in production on 2026-12-09 (it matched
-- 20261209035740). Nothing else changes.
CREATE OR REPLACE FUNCTION public.select_due_guest_messages(p_phase text, p_email_ready boolean, p_sms_ready boolean, p_limit integer DEFAULT 50, p_at timestamp with time zone DEFAULT now(), p_location_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(request_id uuid, order_id uuid)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with eligible as (
    select r.id as request_id,o.id as order_id,l.account_id,
      case when p_phase in ('midstay','arrival') then o.checkin_date else o.checkout_date end as stay_date,
      -- Accepted, then reported undelivered (a text) or bounced (an email).
      exists (select 1 from public.message_send_attempts m where m.order_id=o.id and m.phase=p_phase
        and m.state='accepted' and m.delivery_status in ('undelivered','failed')) as delivery_failed,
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
    where ((p_phase='initial' and ((e.status='pending' and e.sent_at is null) or (e.status='sent' and e.delivery_failed)))
        or (p_phase='reminder' and case when public.has_review_link(e.google_place_url)
              -- Every guest, whatever they rated or wrote, from the morning after the first message.
              then e.status in ('sent','clicked','private_feedback')
                and public.property_day(e.sent_at,e.timezone) < public.property_day(p_at,e.timezone)
              else e.status='sent' and e.sent_at < p_at-interval '72 hours' end)
        or (p_phase='arrival' and e.status='pending')
        or (p_phase='midstay' and e.status in ('pending','sent') and (e.midstay_sent is not true or e.delivery_failed)))
      -- One channel per message: nothing more once one may have reached the guest.
      and not exists (select 1 from public.message_send_attempts m where m.order_id=e.order_id and m.phase=p_phase
        and not (m.state='rejected' or coalesce(m.delivery_status,'') in ('undelivered','failed')))
      and (e.delivery_failed or not exists (
        select 1 from public.message_events ev join public.review_requests er on er.id=ev.request_id
        where er.order_id=e.order_id and (ev.event_type=case p_phase when 'initial' then 'sent'
          when 'reminder' then 'reminder_sent' when 'midstay' then 'midstay_checkin' end
          -- With a link, "clicked" is a Google tap: they are not reminded.
          or (p_phase='reminder' and ev.event_type='clicked'))
      ))
      and (e.delivery_failed or not (p_phase='initial' and exists (select 1 from public.review_requests sr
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
