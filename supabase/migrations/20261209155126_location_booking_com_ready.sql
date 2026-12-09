-- Booking.com holds back guest messages with links it hasn't approved. The host
-- ticks this off in Getting started once ReviewSail is approved in their
-- extranet, or if they don't take Booking.com guests. Nothing can check it.
alter table public.locations
  add column if not exists booking_com_ready boolean not null default false;

comment on column public.locations.booking_com_ready is
  'Host says ReviewSail is approved in their Booking.com extranet, or they do not use Booking.com.';
