begin;

-- New properties must not start sending scheduled guest messages until a host
-- explicitly enables guest check-ins in setup or Settings. Existing rows keep
-- their current value; changing a column default does not rewrite them.
alter table public.locations
  alter column midstay_enabled set default false;

commit;
