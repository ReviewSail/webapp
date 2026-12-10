begin;

-- One photo per property, shown to guests on the review page, the help page and
-- in their emails. The path must sit in the property's own folder, so a row can
-- never point at another property's picture.
alter table public.locations
  add column photo_path text
  check (photo_path is null or photo_path ~ ('^' || id::text || '/[a-z0-9-]+\.jpg$'));

-- Public to read (mail apps and signed-out guests load it). Writing is limited
-- to administrators of the owning account, to JPEG, and to 1 MB.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('property-photos', 'property-photos', true, 1048576, array['image/jpeg']);

create policy "Property photos: admins add" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'property-photos' and public.is_current_user_admin() and exists (
      select 1 from public.locations l
      where l.id::text = split_part(objects.name, '/', 1)
        and l.account_id = public.get_current_account_id()
    )
  );

-- Removing a file needs permission to see it as well as to delete it.
create policy "Property photos: admins see" on storage.objects
  for select to authenticated using (
    bucket_id = 'property-photos' and public.is_current_user_admin() and exists (
      select 1 from public.locations l
      where l.id::text = split_part(objects.name, '/', 1)
        and l.account_id = public.get_current_account_id()
    )
  );

create policy "Property photos: admins remove" on storage.objects
  for delete to authenticated using (
    bucket_id = 'property-photos' and public.is_current_user_admin() and exists (
      select 1 from public.locations l
      where l.id::text = split_part(objects.name, '/', 1)
        and l.account_id = public.get_current_account_id()
    )
  );

-- Guests get the photo through the same narrow doors as the WhatsApp number:
-- a valid stay or property link, or the property's help-page name.
create function guest_feedback_api.read_guest_property_photo(p_mode text, p_target_id uuid)
returns table(photo_path text)
language sql stable security definer set search_path = '' as $$
  select l.photo_path
  from private.feedback_gate_location(p_mode, p_target_id) f
  join public.locations l on l.id = f.location_id;
$$;
revoke all on function guest_feedback_api.read_guest_property_photo(text, uuid) from public;
grant execute on function guest_feedback_api.read_guest_property_photo(text, uuid) to anon, authenticated;

create function public.get_guest_property_photo(p_mode text, p_target_id uuid)
returns table(photo_path text)
language sql stable security invoker set search_path = '' as $$
  select c.photo_path
  from guest_feedback_api.read_guest_property_photo(p_mode, p_target_id) c;
$$;
revoke all on function public.get_guest_property_photo(text, uuid) from public;
grant execute on function public.get_guest_property_photo(text, uuid) to anon, authenticated;

create function guest_feedback_api.read_property_help_photo(p_slug text)
returns table(photo_path text)
language sql stable security definer set search_path = '' as $$
  select l.photo_path from public.locations l
  where l.public_help_slug = p_slug;
$$;
revoke all on function guest_feedback_api.read_property_help_photo(text) from public;
grant execute on function guest_feedback_api.read_property_help_photo(text) to anon, authenticated;

create function public.get_property_help_photo(p_slug text)
returns table(photo_path text)
language sql stable security invoker set search_path = '' as $$
  select c.photo_path
  from guest_feedback_api.read_property_help_photo(p_slug) c;
$$;
revoke all on function public.get_property_help_photo(text) from public;
grant execute on function public.get_property_help_photo(text) to anon, authenticated;

commit;
