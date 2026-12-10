begin;

alter table public.locations add column public_help_slug text unique
  check (public_help_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(public_help_slug) <= 72);

-- Keep a reservation even after deletion: a printed QR must never point to a
-- different property when a name is reused. This table contains no guest data.
create table private.property_help_slug_reservations (slug text primary key);
alter table private.property_help_slug_reservations enable row level security;
revoke all on private.property_help_slug_reservations from public, anon, authenticated;

-- Trigger-only writer. Location RLS still governs the initiating insert/update;
-- callers cannot assign, overwrite or clear the permanent public address.
create function private.assign_property_help_slug()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_base text;
  v_candidate text;
  v_reserved text;
begin
  if tg_op = 'UPDATE' and old.public_help_slug is not null then
    new.public_help_slug := old.public_help_slug;
    return new;
  end if;
  new.public_help_slug := null;
  if nullif(btrim(new.name), '') is null or btrim(new.name) = 'Main Location' then
    return new;
  end if;
  v_base := trim(both '-' from regexp_replace(lower(translate(new.name,
    'ÀÁÂÃÄÅàáâãäåÆæÇçÈÉÊËèéêëÌÍÎÏìíîïÑñÒÓÔÕÖØòóôõöøÙÚÛÜùúûüÝŸýÿ',
    'AAAAAAaaaaaaAaCcEEEEeeeeIIIIiiiiNnOOOOOOooooooUUUUuuuuYYyy')),
    '[^a-z0-9]+', '-', 'g'));
  v_base := rtrim(left(coalesce(nullif(v_base, ''), 'property'), 64), '-');
  v_candidate := v_base;
  loop
    v_reserved := null;
    insert into private.property_help_slug_reservations(slug) values (v_candidate)
      on conflict do nothing returning slug into v_reserved;
    exit when v_reserved is not null;
    v_candidate := v_base || '-' || left(replace(gen_random_uuid()::text, '-', ''), 6);
  end loop;
  new.public_help_slug := v_candidate;
  return new;
end;
$$;
revoke all on function private.assign_property_help_slug() from public, anon, authenticated;
create trigger assign_property_help_slug before insert or update on public.locations
for each row execute function private.assign_property_help_slug();

-- Existing named properties receive a permanent address too. Unnamed setup
-- placeholders wait until their owner first saves a meaningful property name.
update public.locations set name = name where name is not null and btrim(name) <> 'Main Location';

-- Match the existing public-feedback boundary: guests see only public property
-- context, never account membership, bookings or feedback. No table SELECT grant.
create function guest_feedback_api.read_property_help_context(p_slug text)
returns table(location_id uuid, location_name text, recovery_email text)
language sql stable security definer set search_path = '' as $$
  select l.id, l.name, l.recovery_email from public.locations l
  where l.public_help_slug = p_slug;
$$;
revoke all on function guest_feedback_api.read_property_help_context(text) from public;
grant execute on function guest_feedback_api.read_property_help_context(text) to anon, authenticated;
create function public.get_property_help_context(p_slug text)
returns table(location_id uuid, location_name text, recovery_email text)
language sql stable security invoker set search_path = '' as $$
  select * from guest_feedback_api.read_property_help_context(p_slug);
$$;
revoke all on function public.get_property_help_context(text) from public;
grant execute on function public.get_property_help_context(text) to anon, authenticated;

commit;
