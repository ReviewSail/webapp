begin;
-- Where a property's guests book, as the host ticks it in setup or Settings.
-- The app shows only what fits: nothing about Airbnb to a Booking.com-only
-- host, no Booking.com step to a direct-only one. Null means the host hasn't
-- said, and they see everything, as before. Sending doesn't read this: an
-- Airbnb stay is never messaged whatever is ticked (message_send_is_due).
alter table public.locations
  add column booking_sites text[]
  check (booking_sites is null or (
    cardinality(booking_sites) between 1 and 4
    and booking_sites <@ array['booking_com', 'airbnb', 'direct', 'other']::text[]
  ));
comment on column public.locations.booking_sites is
  'Where the host says guests book: booking_com, airbnb, direct, other. Null: not answered, so the app shows everything.';

-- The printed help page tells Airbnb guests to use the Airbnb app. Guests get
-- whether to say so through the same narrow doors as the photo and WhatsApp
-- number: the property's help-page name, or a valid property link.
create function guest_feedback_api.read_guest_property_takes_airbnb(p_mode text, p_target_id uuid)
returns table(takes_airbnb boolean)
language sql stable security definer set search_path = '' as $$
  select l.booking_sites is null or 'airbnb' = any(l.booking_sites)
  from private.feedback_gate_location(p_mode, p_target_id) f
  join public.locations l on l.id = f.location_id;
$$;
revoke all on function guest_feedback_api.read_guest_property_takes_airbnb(text, uuid) from public;
grant execute on function guest_feedback_api.read_guest_property_takes_airbnb(text, uuid) to anon, authenticated;

create function public.get_guest_property_takes_airbnb(p_mode text, p_target_id uuid)
returns table(takes_airbnb boolean)
language sql stable security invoker set search_path = '' as $$
  select c.takes_airbnb
  from guest_feedback_api.read_guest_property_takes_airbnb(p_mode, p_target_id) c;
$$;
revoke all on function public.get_guest_property_takes_airbnb(text, uuid) from public;
grant execute on function public.get_guest_property_takes_airbnb(text, uuid) to anon, authenticated;

create function guest_feedback_api.read_property_help_takes_airbnb(p_slug text)
returns table(takes_airbnb boolean)
language sql stable security definer set search_path = '' as $$
  select l.booking_sites is null or 'airbnb' = any(l.booking_sites)
  from public.locations l
  where l.public_help_slug = p_slug;
$$;
revoke all on function guest_feedback_api.read_property_help_takes_airbnb(text) from public;
grant execute on function guest_feedback_api.read_property_help_takes_airbnb(text) to anon, authenticated;

create function public.get_property_help_takes_airbnb(p_slug text)
returns table(takes_airbnb boolean)
language sql stable security invoker set search_path = '' as $$
  select c.takes_airbnb
  from guest_feedback_api.read_property_help_takes_airbnb(p_slug) c;
$$;
revoke all on function public.get_property_help_takes_airbnb(text) from public;
grant execute on function public.get_property_help_takes_airbnb(text) to anon, authenticated;
commit;
