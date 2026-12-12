-- One optional photo per app feedback note. The send-app-feedback function
-- saves it to this private bucket with the service role, under
-- <account id>/<random id>.jpg, and keeps the path on the note. Nobody uploads
-- from the browser. The App feedback page shows a photo through a short-lived
-- signed link, which needs this read rule: a team sees its own photos only.
alter table public.app_feedback
  add column photo_path text check (char_length(photo_path) <= 200);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('app-feedback-photos', 'app-feedback-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy app_feedback_photos_read_own_team
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'app-feedback-photos'
    and (storage.foldername(name))[1] = (select public.get_current_account_id())::text
  );
