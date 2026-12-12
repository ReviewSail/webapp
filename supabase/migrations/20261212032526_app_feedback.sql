-- Feedback about ReviewSail itself, sent from the "Feedback on the app" button
-- in the sidebar. Not guest feedback: that lives in guest_feedback.
--
-- Nobody writes here from the browser. The send-app-feedback edge function
-- checks who is signed in, stamps the account, sender and property itself (so
-- none of them can be claimed by the caller), saves the row with the service
-- role and emails it to the ReviewSail inbox. Everyone on an account can read
-- their own team's notes on the App feedback page.
--
-- The property name and sender email are copies taken at the time, not
-- foreign keys: a note should still say where it came from after the
-- property is renamed or deleted.
create table public.app_feedback (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  user_id uuid,
  user_email text,
  location_id uuid,
  property_name text,
  kind text not null check (kind in ('broken', 'confusing', 'idea', 'love')),
  message text not null check (char_length(message) between 1 and 4000),
  expected text check (char_length(expected) <= 4000),
  page text check (char_length(page) <= 500),
  device text check (char_length(device) <= 300),
  app_version text check (char_length(app_version) <= 100),
  emailed boolean not null default false,
  created_at timestamptz not null default now()
);

create index app_feedback_account_created_idx
  on public.app_feedback (account_id, created_at desc);

alter table public.app_feedback enable row level security;

create policy app_feedback_read_own_team
  on public.app_feedback
  for select
  to authenticated
  using (account_id = (select public.get_current_account_id()));

-- Reads only. With RLS on and no write policy, writes are refused anyway; the
-- revoke makes that explicit rather than an accident of a missing policy.
revoke all on public.app_feedback from anon;
revoke insert, update, delete, truncate on public.app_feedback from authenticated;
