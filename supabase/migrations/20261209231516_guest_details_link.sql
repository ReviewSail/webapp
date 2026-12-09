-- The guest details link (/stay/:code). A host pastes it into a direct-booking
-- confirmation; the guest adds their own stay, and it is messaged like any
-- other booking. The code is a secret (unlike public_help_slug, which follows
-- the property's name), and an admin can replace it if it gets passed around.

-- A volatile default fills existing rows one by one without firing row
-- triggers, so no other column of any property changes here.
alter table public.locations
  add column guest_link_code text not null default left(replace(gen_random_uuid()::text, '-', ''), 16);
create unique index locations_guest_link_code_key on public.locations (guest_link_code);

-- The property's name, for the guest's page. Nothing else about it.
create or replace function guest_feedback_api.read_guest_link_context(p_code text)
returns table(location_name text)
language sql stable security definer
set search_path = ''
as $$
  select l.name from public.locations l
  where p_code ~ '^[0-9a-f]{16}$' and l.guest_link_code = p_code;
$$;

-- Adds the guest's stay. Answers only added, busy, invalid, not_found or
-- error: never a database message, and an existing stay also answers
-- "added", so the link can't be used to find out who is booked.
create or replace function guest_feedback_api.add_stay_from_guest_link(
  p_code text, p_first_name text, p_last_name text, p_email text, p_phone text, p_checkin date, p_checkout date)
returns jsonb
language plpgsql security definer
set search_path = ''
set lock_timeout = '5s'
as $$
declare
  v_location uuid; v_account uuid; v_tz text; v_today date;
  v_first text := btrim(coalesce(p_first_name, ''));
  v_last text := btrim(coalesce(p_last_name, ''));
  v_email text := nullif(lower(btrim(p_email)), '');
  v_phone_raw text := nullif(btrim(p_phone), '');
  v_phone text := nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'), '');
  v_key text; v_customer uuid; v_order uuid;
begin
  if p_code is null or p_code !~ '^[0-9a-f]{16}$' then return jsonb_build_object('status', 'not_found'); end if;
  select l.id, l.account_id, l.timezone into v_location, v_account, v_tz
    from public.locations l where l.guest_link_code = p_code;
  if v_location is null then return jsonb_build_object('status', 'not_found'); end if;
  if not exists (select 1 from private.known_timezones z where z.name = coalesce(v_tz, 'UTC')) then v_tz := 'UTC'; end if;
  v_today := (now() at time zone coalesce(v_tz, 'UTC'))::date;

  -- The same rules the page shows the guest, checked against the property's day.
  if v_first = '' or length(v_first) > 100 or length(v_last) > 100
     or v_email is null or length(v_email) > 320 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
     or (v_phone_raw is not null and (length(v_phone_raw) > 30 or coalesce(length(v_phone), 0) not between 7 and 15))
     or p_checkin is null or p_checkout is null or p_checkin > p_checkout or p_checkout - p_checkin > 60
     or p_checkout < v_today or p_checkout > v_today + 365 then
    return jsonb_build_object('status', 'invalid');
  end if;

  -- Same lock as import_guest_batch, so a link and an upload never race.
  perform pg_advisory_xact_lock(hashtextextended(v_location::text, 7281));
  v_key := jsonb_build_array('guest_link', v_email, p_checkout)::text;
  if exists (select 1 from public.orders o where o.location_id = v_location and o.import_key = v_key)
     or exists (select 1 from public.orders o join public.customers c on c.id = o.customer_id
       where o.location_id = v_location and c.account_id = v_account
         and (o.checkout_date at time zone 'UTC')::date = p_checkout
         and lower(btrim(c.email)) = v_email) then
    return jsonb_build_object('status', 'added');
  end if;
  -- At most 20 new stays a day through the link: a leaked link can't be used
  -- to send messages to a list of strangers.
  if (select count(*) from public.orders o where o.location_id = v_location
      and o.import_key like '["guest_link"%' and o.created_at > now() - interval '1 day') >= 20 then
    return jsonb_build_object('status', 'busy');
  end if;

  insert into public.customers(account_id, first_name, last_name, email, phone)
    values (v_account, v_first, v_last, v_email, v_phone_raw) returning id into v_customer;
  insert into public.orders(location_id, customer_id, checkout_date, checkin_date, source, status, import_key)
    values (v_location, v_customer, p_checkout::timestamp at time zone 'UTC', p_checkin::timestamp at time zone 'UTC',
      'direct', 'completed', v_key) returning id into v_order;
  -- The suppression trigger still applies to anyone who opted out before.
  insert into public.review_requests(order_id, status) values (v_order, 'pending');
  return jsonb_build_object('status', 'added');
exception when others then
  return jsonb_build_object('status', 'error');
end;
$$;

create or replace function public.get_guest_link_context(p_code text)
returns table(location_name text)
language sql stable
set search_path = ''
as $$ select * from guest_feedback_api.read_guest_link_context(p_code); $$;

create or replace function public.add_stay_from_guest_link(
  p_code text, p_first_name text, p_last_name text, p_email text, p_phone text, p_checkin date, p_checkout date)
returns jsonb
language sql
set search_path = ''
as $$ select guest_feedback_api.add_stay_from_guest_link(p_code, p_first_name, p_last_name, p_email, p_phone, p_checkin, p_checkout); $$;

-- A new code; the old link stops working. Runs as the caller, so the
-- locations policy decides: only an admin of the property's account gets a
-- code back, anyone else gets null.
create or replace function public.reset_guest_link(p_location_id uuid)
returns text
language sql
set search_path = ''
as $$
  update public.locations set guest_link_code = left(replace(gen_random_uuid()::text, '-', ''), 16)
  where id = p_location_id returning guest_link_code;
$$;

revoke all on function guest_feedback_api.read_guest_link_context(text) from public;
revoke all on function guest_feedback_api.add_stay_from_guest_link(text, text, text, text, text, date, date) from public;
revoke all on function public.get_guest_link_context(text) from public;
revoke all on function public.add_stay_from_guest_link(text, text, text, text, text, date, date) from public;
revoke all on function public.reset_guest_link(uuid) from public, anon;
grant execute on function guest_feedback_api.read_guest_link_context(text) to anon, authenticated;
grant execute on function guest_feedback_api.add_stay_from_guest_link(text, text, text, text, text, date, date) to anon, authenticated;
grant execute on function public.get_guest_link_context(text) to anon, authenticated;
grant execute on function public.add_stay_from_guest_link(text, text, text, text, text, date, date) to anon, authenticated;
grant execute on function public.reset_guest_link(uuid) to authenticated;

notify pgrst, 'reload schema';
