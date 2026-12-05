-- The schema-only Preview import retained the public report_stay_issue
-- wrapper but omitted its implementation in guest_feedback_api. Restore the
-- narrow delegator used by the guest help form; the existing private helper
-- validates the payload, stores the report, and handles idempotency.
create or replace function guest_feedback_api.report_issue(
  p_mode text,
  p_target_id uuid,
  p_submission_id uuid,
  p_message text,
  p_email text
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.save_feedback_or_issue(
    p_mode, p_target_id, p_submission_id, null, p_message, null, p_email, true
  );
$$;

revoke all on function guest_feedback_api.report_issue(text, uuid, uuid, text, text) from public;
grant execute on function guest_feedback_api.report_issue(text, uuid, uuid, text, text) to anon, authenticated;
