-- Pin active SECURITY DEFINER RPCs to an empty search_path. Every relation in
-- these function bodies is schema-qualified, so this preserves behavior while
-- preventing an unexpected object from shadowing the intended tables.
begin;

alter function public.accept_invitation(text) set search_path = '';
alter function public.get_current_account_id() set search_path = '';
alter function public.is_current_user_admin() set search_path = '';
alter function public.record_request_event(uuid, text) set search_path = '';
alter function public.submit_opt_out(uuid) set search_path = '';

commit;
