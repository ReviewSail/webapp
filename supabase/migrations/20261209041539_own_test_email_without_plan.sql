-- "Email me a test" during setup, before the owner has a plan. Without an
-- active or trial plan, the only message that may be claimed is a test stay's
-- first message, sent by hand, by email, to the email of a person on that
-- account, and at most 3 such test emails in 24 hours per account.
-- Everything else is unchanged: every other message still needs a plan.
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
     or (v_order.source='reviewsail_test' and (p_manual is not true or p_phase<>'initial')) then
    return jsonb_build_object('claimed',false,'reason','not_eligible');
  end if;
  if not exists (select 1 from public.accounts a where a.id=v_location.account_id
                 and a.subscription_status in ('active','trialing')) then
    -- No plan: only the owner's own test email, a few times a day.
    if not (v_order.source='reviewsail_test' and p_manual is true and p_phase='initial' and p_channel='email'
        and exists (select 1 from public.users u where u.account_id=v_location.account_id
                    and nullif(lower(btrim(u.email)),'') = lower(btrim(p_destination)))) then
      return jsonb_build_object('claimed',false,'reason','not_eligible');
    end if;
    if (select count(*) from public.message_send_attempts a
          join public.orders o2 on o2.id=a.order_id
          join public.locations l2 on l2.id=o2.location_id
        where l2.account_id=v_location.account_id and o2.source='reviewsail_test'
          and a.started_at > now()-interval '24 hours') >= 3 then
      return jsonb_build_object('claimed',false,'reason','test_limit');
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
