-- Restore the authenticated host inbox functions omitted from the schema-only
-- Preview import. Guest-facing submission remains separate from these reads.
create or replace function guest_feedback_api.issues(
  p_status text,
  p_id uuid,
  p_before timestamptz,
  p_offset integer
)
returns table(id uuid, property text, message text, contact text, reported timestamptz, status text)
language sql
stable
security definer
set search_path = ''
as $$
  select f.id, l.name, f.feedback_text,
    coalesce(f.guest_email, c.email, c.phone), f.created_at, i.status
  from private.stay_issues i
  join public.guest_feedback f on f.id = i.feedback_id
  join public.locations l on l.id = f.location_id
  join public.users u on u.id = auth.uid()
    and u.account_id = l.account_id
    and u.role in ('admin', 'staff')
  left join public.review_requests r on r.id = f.request_id
  left join public.orders o on o.id = r.order_id and o.location_id = l.id
  left join public.customers c on c.id = o.customer_id and c.account_id = l.account_id
  where (p_id is null or f.id = p_id)
    and (p_status is null or i.status = p_status)
    and (p_before is null or f.created_at <= p_before)
  order by f.created_at desc, f.id
  limit 51 offset greatest(0, p_offset);
$$;
revoke all on function guest_feedback_api.issues(text, uuid, timestamptz, integer) from public;
grant execute on function guest_feedback_api.issues(text, uuid, timestamptz, integer) to authenticated;

create or replace function guest_feedback_api.change_issue(p_id uuid, p_status text)
returns boolean
language sql
security definer
set search_path = ''
as $$
  with changed as (
    update private.stay_issues i
    set status = p_status
    from public.guest_feedback f, public.locations l, public.users u
    where i.feedback_id = p_id
      and f.id = i.feedback_id
      and l.id = f.location_id
      and u.id = auth.uid()
      and u.account_id = l.account_id
      and u.role in ('staff', 'admin')
    returning 1
  )
  select exists(select 1 from changed);
$$;
revoke all on function guest_feedback_api.change_issue(uuid, text) from public;
grant execute on function guest_feedback_api.change_issue(uuid, text) to authenticated;
