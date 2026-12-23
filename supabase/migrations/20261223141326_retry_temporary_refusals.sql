-- A message its provider refused for now is tried again.
--
-- Too many requests, a used-up quota, or a key or sending domain that needs
-- fixing says nothing about the message: it was not sent, and the same one can
-- go later. It used to be recorded like a bad address, which is never tried
-- again. Now it leaves no record, as an account's own limit doesn't, so the
-- hourly run picks it up while it is still due. The sender names this case
-- 'provider_unavailable'; every other refusal is kept as before.

-- Putting back the record a refused resend had replaced.
grant delete on private.replaced_send_attempts to service_role;

-- finish_message_send as of 20261223050659, with that case.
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
  if p_state='rejected' and p_reason='provider_unavailable' then
    -- Set to rejected first, so the account isn't charged a send for it.
    delete from public.message_send_attempts
      where order_id=p_order_id and phase=p_phase and channel=p_channel;
    -- A resend to a corrected address: what it replaced is the record again.
    with back as (delete from private.replaced_send_attempts r where r.replaced_by=p_claim_token returning r.*)
    insert into public.message_send_attempts(order_id,request_id,phase,channel,claim_token,sent_to,state,provider_id,reason,
        started_at,finished_at,destination_country,segments,cost_estimate_usd,delivery_status,delivery_error)
      select b.order_id,v_attempt.request_id,b.phase,b.channel,gen_random_uuid(),b.sent_to,b.state,b.provider_id,b.reason,
        b.started_at,b.finished_at,b.destination_country,b.segments,b.cost_estimate_usd,b.delivery_status,b.delivery_error
      from back b;
    return true;
  end if;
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
