-- Which channel manager a host says they use, asked during setup. It only
-- records the answer: nothing connects to the channel manager yet. It tells
-- us which connection to build first.
alter table public.locations
  add column if not exists channel_manager text
  check (channel_manager is null or char_length(btrim(channel_manager)) between 1 and 60);

comment on column public.locations.channel_manager is
  'Channel manager the host says they use (setup answer only; no connection).';
