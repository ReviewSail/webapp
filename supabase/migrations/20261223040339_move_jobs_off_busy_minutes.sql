-- Background jobs sometimes never reached their function: Supabase answered
-- 503 "connection timeout" before our code ran. Every failure seen on 22 and
-- 23 Dec 2026 fell on a minute divisible by five, about 1 in 20 of those calls;
-- none of the calls in other minutes failed. So:
--
--   * no job runs on a minute divisible by five, except the alert worker, which
--     runs every minute and catches up a minute later;
--   * each job runs twice, 30 minutes apart, so one lost call is made good.
--
-- A second run repeats nothing. Guest messages and summaries are claimed once
-- in the database (message_send_attempts, digest_send_attempts), and deletions
-- hold a ten-minute lease.
--
-- message_send_is_due and upcoming_guest_messages still reckon in whole UTC
-- hours. That stays safe: a message due on the hour is still due seven minutes
-- later in every timezone, before the 20:00 cut-off, so it leaves a few minutes
-- past the hour the app shows.
--
-- Only the times change. Commands, owner and active state stay as they are.
do $migration$
declare
  wanted record;
  job record;
begin
  for wanted in
    select * from (values
      ('invoke-process-reviews',   '0 * * * *',  '7,37 * * * *',  '/functions/v1/process-reviews'),
      ('invoke-weekly-summary',    '0 8 * * 1',  '11,41 8 * * 1', '/functions/v1/weekly-summary'),
      ('invoke-monthly-summary',   '0 13 1 * *', '11,41 13 1 * *', '/functions/v1/weekly-summary'),
      ('invoke-account-deletions', '20 * * * *', '23,53 * * * *', '/functions/v1/delete-account')
    ) as v(name, old_schedule, new_schedule, target)
  loop
    select jobid, schedule, command into job from cron.job where jobname = wanted.name;
    if not found then
      raise exception 'Cron job % is missing; inspect before scheduling', wanted.name;
    end if;
    if job.schedule not in (wanted.old_schedule, wanted.new_schedule)
       or position(wanted.target in job.command) = 0
       or position('private.cron_auth_header()' in job.command) = 0 then
      raise exception 'Cron job % differs from the reviewed one; inspect before altering', wanted.name;
    end if;
    perform cron.alter_job(job.jobid, schedule := wanted.new_schedule);
  end loop;
end
$migration$;
