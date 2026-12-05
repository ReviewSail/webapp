begin;

-- Cache stable identity helpers once per statement instead of evaluating them
-- once for every candidate row.
drop policy if exists digest_settings_delete_policy on public.digest_settings;
create policy digest_settings_delete_policy
  on public.digest_settings for delete to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists digest_settings_insert_policy on public.digest_settings;
create policy digest_settings_insert_policy
  on public.digest_settings for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists digest_settings_select_policy on public.digest_settings;
create policy digest_settings_select_policy
  on public.digest_settings for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists digest_settings_update_policy on public.digest_settings;
create policy digest_settings_update_policy
  on public.digest_settings for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- The former admin ALL policy also applied to SELECT, overlapping with the
-- wider same-account read policy. Keep broad same-account reads and put admin
-- checks on writes only. This preserves the old OR-combined SELECT behavior.
drop policy if exists "Users can manage their account locations" on public.locations;
drop policy if exists "Members can view their account locations" on public.locations;

create policy "Members can view their account locations"
  on public.locations for select to authenticated
  using (account_id = (select public.get_current_account_id()));

create policy "Admins can insert their account locations"
  on public.locations for insert to authenticated
  with check (
    account_id = (select public.get_current_account_id())
    and (select public.is_current_user_admin())
  );

create policy "Admins can update their account locations"
  on public.locations for update to authenticated
  using (
    account_id = (select public.get_current_account_id())
    and (select public.is_current_user_admin())
  )
  with check (
    account_id = (select public.get_current_account_id())
    and (select public.is_current_user_admin())
  );

create policy "Admins can delete their account locations"
  on public.locations for delete to authenticated
  using (
    account_id = (select public.get_current_account_id())
    and (select public.is_current_user_admin())
  );

drop policy if exists "Admins can manage account members" on public.users;
drop policy if exists "Users can view account members" on public.users;

create policy "Users can view account members"
  on public.users for select to authenticated
  using (account_id = (select public.get_current_account_id()));

create policy "Admins can insert account members"
  on public.users for insert to authenticated
  with check (
    account_id = (select public.get_current_account_id())
    and (select public.is_current_user_admin())
  );

create policy "Admins can update account members"
  on public.users for update to authenticated
  using (
    account_id = (select public.get_current_account_id())
    and (select public.is_current_user_admin())
  )
  with check (
    account_id = (select public.get_current_account_id())
    and (select public.is_current_user_admin())
  );

create policy "Admins can delete account members"
  on public.users for delete to authenticated
  using (
    account_id = (select public.get_current_account_id())
    and (select public.is_current_user_admin())
  );

commit;
