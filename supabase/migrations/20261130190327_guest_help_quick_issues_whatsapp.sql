begin;

-- Optional public contact. Store only a country-code number in E.164 form;
-- existing locations remain valid and show no WhatsApp action until set.
alter table public.locations
  add column whatsapp_phone text
  check (whatsapp_phone is null or whatsapp_phone ~ '^\+[1-9][0-9]{7,14}$');

-- Keep anonymous guest access behind narrow functions. A stay-specific link
-- returns the property's public WhatsApp contact only while the existing
-- feedback gate considers that request valid.
create function guest_feedback_api.read_guest_help_whatsapp(p_mode text, p_target_id uuid)
returns table(whatsapp_phone text)
language sql stable security definer set search_path = '' as $$
  select l.whatsapp_phone
  from private.feedback_gate_location(p_mode, p_target_id) f
  join public.locations l on l.id = f.location_id;
$$;
revoke all on function guest_feedback_api.read_guest_help_whatsapp(text, uuid) from public;
grant execute on function guest_feedback_api.read_guest_help_whatsapp(text, uuid) to anon, authenticated;

create function public.get_guest_help_whatsapp(p_mode text, p_target_id uuid)
returns table(whatsapp_phone text)
language sql stable security invoker set search_path = '' as $$
  select c.whatsapp_phone
  from guest_feedback_api.read_guest_help_whatsapp(p_mode, p_target_id) c;
$$;
revoke all on function public.get_guest_help_whatsapp(text, uuid) from public;
grant execute on function public.get_guest_help_whatsapp(text, uuid) to anon, authenticated;

-- Stable property-help pages use their own slug capability and expose the
-- same optional public contact without returning the locations row itself.
create function guest_feedback_api.read_property_help_whatsapp(p_slug text)
returns table(whatsapp_phone text)
language sql stable security definer set search_path = '' as $$
  select l.whatsapp_phone from public.locations l
  where l.public_help_slug = p_slug;
$$;
revoke all on function guest_feedback_api.read_property_help_whatsapp(text) from public;
grant execute on function guest_feedback_api.read_property_help_whatsapp(text) to anon, authenticated;

create function public.get_property_help_whatsapp(p_slug text)
returns table(whatsapp_phone text)
language sql stable security invoker set search_path = '' as $$
  select c.whatsapp_phone
  from guest_feedback_api.read_property_help_whatsapp(p_slug) c;
$$;
revoke all on function public.get_property_help_whatsapp(text) from public;
grant execute on function public.get_property_help_whatsapp(text) to anon, authenticated;

commit;
