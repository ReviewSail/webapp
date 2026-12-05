-- Restore the intended least-privilege RPC grants after the schema-only Preview
-- import. Trigger functions are still invoked by their triggers after EXECUTE
-- is revoked from API roles.
begin;

-- Account helpers are used by authenticated application policies only.
revoke all on function public.get_current_account_id() from public, anon, authenticated, service_role;
grant execute on function public.get_current_account_id() to authenticated;

revoke all on function public.is_current_user_admin() from public, anon, authenticated, service_role;
grant execute on function public.is_current_user_admin() to authenticated;

-- Invitation redemption must use the signed-in identity and matching email.
revoke all on function public.accept_invitation(text) from public, anon, authenticated, service_role;
grant execute on function public.accept_invitation(text) to authenticated;

-- These are trigger-only functions, never public RPCs.
revoke all on function public.handle_new_auth_user() from public, anon, authenticated, service_role;
revoke all on function public.handle_new_guest_feedback() from public, anon, authenticated, service_role;
revoke all on function public.prevent_last_admin_removal() from public, anon, authenticated, service_role;

-- Retired guest APIs lack the current idempotency/receipt safeguards. The app
-- now uses submit_guest_feedback_v2 and the slug/capability scoped APIs.
revoke all on function public.submit_guest_feedback(uuid, integer, text, text, text)
  from public, anon, authenticated, service_role;
revoke all on function public.submit_property_feedback(uuid, integer, text, text, text)
  from public, anon, authenticated, service_role;

-- These old lookups accept raw row IDs and return host contact details. The
-- current guest flows use guest_feedback_api's scoped context functions.
revoke all on function public.get_feedback_gate_context(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.get_property_gate_context(uuid)
  from public, anon, authenticated, service_role;

-- Keep the active guest event RPC, but permit only the events used by the app
-- and make each state transition one-shot to prevent duplicate analytics rows.
create or replace function public.record_request_event(p_request_id uuid, p_event text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  updated_count integer;
begin
  if p_event not in ('clicked', 'already_reviewed') then
    raise exception 'Unsupported request event: %', p_event;
  end if;

  if p_event = 'clicked' then
    update public.review_requests
       set status = 'clicked'
     where id = p_request_id
       and status in ('pending', 'sent');
  else
    update public.review_requests
       set status = 'already_reviewed'
     where id = p_request_id
       and status in ('pending', 'sent', 'clicked');
  end if;

  get diagnostics updated_count = row_count;

  if updated_count > 0 then
    insert into public.message_events (request_id, event_type)
    values (p_request_id, p_event);
  end if;

  return updated_count > 0;
end;
$$;
revoke all on function public.record_request_event(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.record_request_event(uuid, text)
  to anon, authenticated, service_role;

-- Unsubscribe remains a public capability link; no contact fields are accepted
-- from the caller and the function derives the contact from the request row.
revoke all on function public.submit_opt_out(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.submit_opt_out(uuid)
  to anon, authenticated, service_role;

commit;
