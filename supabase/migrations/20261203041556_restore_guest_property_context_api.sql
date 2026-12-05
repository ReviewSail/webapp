-- The schema-only Preview import omitted guest_feedback_api while retaining
-- public RPC wrappers that delegate to it. Restore only the narrow guest
-- context lookups needed by the guest help pages. These expose property name,
-- host contact, and optional WhatsApp number; they do not expose account or
-- guest records.
create schema if not exists guest_feedback_api;
grant usage on schema guest_feedback_api to anon, authenticated;

create or replace function guest_feedback_api.read_guest_feedback_context(p_mode text, p_target_id uuid)
returns table(location_id uuid, location_name text, google_place_url text, recovery_email text)
language sql stable security definer set search_path = '' as $$
  select l.location_id, l.location_name, l.google_place_url, l.recovery_email
  from private.feedback_gate_location(p_mode, p_target_id) l;
$$;
revoke all on function guest_feedback_api.read_guest_feedback_context(text, uuid) from public;
grant execute on function guest_feedback_api.read_guest_feedback_context(text, uuid) to anon, authenticated;

create or replace function guest_feedback_api.read_guest_help_whatsapp(p_mode text, p_target_id uuid)
returns table(whatsapp_phone text)
language sql stable security definer set search_path = '' as $$
  select l.whatsapp_phone
  from private.feedback_gate_location(p_mode, p_target_id) f
  join public.locations l on l.id = f.location_id;
$$;
revoke all on function guest_feedback_api.read_guest_help_whatsapp(text, uuid) from public;
grant execute on function guest_feedback_api.read_guest_help_whatsapp(text, uuid) to anon, authenticated;

create or replace function guest_feedback_api.read_property_help_context(p_slug text)
returns table(location_id uuid, location_name text, recovery_email text)
language sql stable security definer set search_path = '' as $$
  select l.id, l.name, l.recovery_email
  from public.locations l
  where l.public_help_slug = p_slug;
$$;
revoke all on function guest_feedback_api.read_property_help_context(text) from public;
grant execute on function guest_feedback_api.read_property_help_context(text) to anon, authenticated;

create or replace function guest_feedback_api.read_property_help_whatsapp(p_slug text)
returns table(whatsapp_phone text)
language sql stable security definer set search_path = '' as $$
  select l.whatsapp_phone
  from public.locations l
  where l.public_help_slug = p_slug;
$$;
revoke all on function guest_feedback_api.read_property_help_whatsapp(text) from public;
grant execute on function guest_feedback_api.read_property_help_whatsapp(text) to anon, authenticated;
