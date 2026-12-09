-- The printed help code is seen by every guest, Airbnb's too, and Airbnb bars
-- hosts from asking its guests for an email or phone (Help Center article 4169,
-- bookings from 20 Nov 2026). So a problem reported from the property help page
-- no longer needs an email, and any email an old copy of the page still sends
-- is not kept. Stay-specific help links (sent only to non-Airbnb guests) and
-- ratings are unchanged. The rest is the live definition, unchanged.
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
  v_total integer; v_actionable integer;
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
    select count(*), count(*) filter (where gf.kind <> 'rating') into v_total, v_actionable
      from public.guest_feedback gf join public.review_requests rr on rr.id = gf.request_id
      where gf.location_id = v_location.location_id and rr.origin = 'qr' and gf.created_at > now() - interval '1 hour';
    if v_total >= 200 or (v_kind <> 'rating' and v_actionable >= 15) then
      return jsonb_build_object('status', 'rate_limited');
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
    select count(*) into v_total from public.guest_feedback gf
      where gf.request_id = v_request and gf.created_at > now() - interval '1 hour';
    if v_total >= 5 then return jsonb_build_object('status', 'rate_limited'); end if;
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
