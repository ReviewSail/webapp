-- "Get found on maps" in Settings. Google and Apple take guesthouses and hotels
-- but not private homes, so the host says which theirs is, and ticks it off once
-- a guesthouse or hotel is listed. Nothing in ReviewSail can check it.
alter table public.locations
  add column place_kind text check (place_kind in ('home', 'lodging')),
  add column maps_done boolean not null default false;

comment on column public.locations.place_kind is
  'What the host says the property is: a home guests rent, or a guesthouse or hotel. Null until they say.';
comment on column public.locations.maps_done is
  'Host says the property is listed on the maps they want. Stops the reminder on the Overview.';
