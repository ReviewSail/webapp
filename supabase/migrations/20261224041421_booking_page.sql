-- The property's public page on Booking.com, so Review replies can open its
-- reviews directly. Pasted by the host in Settings; the app saves it without
-- the language and tracking Booking.com adds (lib/reviewPages).
alter table public.locations
  add column booking_page_url text
  constraint locations_booking_page
  check (booking_page_url ~ '^https://www\.booking\.com/hotel/[a-z]{2}/[a-z0-9][a-z0-9_-]{0,200}\.html$');

comment on column public.locations.booking_page_url is
  'The property''s public page on Booking.com. Null until the host gives it.';
