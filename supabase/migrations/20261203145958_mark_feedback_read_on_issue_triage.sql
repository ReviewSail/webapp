-- A host who changes a stay-issue status has reviewed the related guest message.
-- Keep the issue status and inbox read marker in sync in the same transaction.
create or replace function guest_feedback_api.change_issue(p_id uuid, p_status text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_feedback_id uuid;
begin
  if p_status not in ('New', 'In progress', 'Resolved') then
    return false;
  end if;

  update private.stay_issues i
  set status = p_status
  from public.guest_feedback f, public.locations l, public.users u
  where i.feedback_id = p_id
    and f.id = i.feedback_id
    and l.id = f.location_id
    and u.id = auth.uid()
    and u.account_id = l.account_id
    and u.role in ('staff', 'admin')
  returning i.feedback_id into v_feedback_id;

  if v_feedback_id is null then
    return false;
  end if;

  update public.guest_feedback
  set is_read = true
  where id = v_feedback_id and is_read = false;

  return true;
end;
$$;

revoke all on function guest_feedback_api.change_issue(uuid, text) from public;
grant execute on function guest_feedback_api.change_issue(uuid, text) to authenticated;
