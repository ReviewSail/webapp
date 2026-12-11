-- Short guest links. A text carries reviewsail.com/r/K7pQ2xMa9Z instead of
-- https://app.reviewsail.com/r/<22-character request id>: 27 characters, not 51,
-- so every standard text fits in one. Each link a guest gets (the feedback page,
-- Google, stop messages, check-in help, "already reviewed") has its own random
-- 10-character code, kept here.
--
-- The code is the secret, as the request id was: whoever holds it opens that
-- one guest's page, nothing else. Old links still work; the app decodes them as
-- before.

create table public.guest_links (
  -- Letters and digits without look-alikes (no 0 O 1 I l o): 56^10, about 3 x 10^17.
  code text primary key
    check (code ~ '^[23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz]{10}$'),
  request_id uuid not null references public.review_requests(id) on delete cascade,
  page text not null check (page in ('review', 'google', 'stop', 'help', 'reviewed')),
  created_at timestamptz not null default now(),
  unique (request_id, page)
);

-- Only the send worker and the two functions below touch it.
alter table public.guest_links enable row level security;
revoke all on table public.guest_links from public, anon, authenticated;

-- A new random code. gen_random_uuid() draws from the server's strong random
-- source; 14 of a UUID's 16 bytes are random (bytes 6 and 8 carry its version).
create function private.new_guest_link_code()
returns text
language plpgsql volatile
set search_path = ''
as $$
declare
  v_alphabet constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';
  v_code text := '';
  v_bytes bytea;
  v_byte int;
  v_index int;
begin
  while length(v_code) < 10 loop
    v_bytes := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    foreach v_index in array array[0, 1, 2, 3, 4, 5, 7, 9, 10, 11, 12, 13, 14, 15] loop
      v_byte := get_byte(v_bytes, v_index);
      -- 224 = 4 x 56. A byte above it would make the first letters likelier.
      if v_byte < 224 and length(v_code) < 10 then
        v_code := v_code || substr(v_alphabet, v_byte % 56 + 1, 1);
      end if;
    end loop;
  end loop;
  return v_code;
end;
$$;

-- The send worker's: the codes for one request's pages, made on first use and
-- the same ever after, so a guest's second message repeats the first link.
-- Returns {"review": "K7pQ2xMa9Z", ...}.
create function public.guest_link_codes(p_request_id uuid, p_pages text[])
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_page text;
  v_code text;
  v_codes jsonb := '{}'::jsonb;
begin
  foreach v_page in array coalesce(p_pages, '{}'::text[]) loop
    v_code := null;
    while v_code is null loop
      select g.code into v_code from public.guest_links g
        where g.request_id = p_request_id and g.page = v_page;
      if v_code is null then
        begin
          -- Two workers at once: the second does nothing and reads the first's.
          insert into public.guest_links(code, request_id, page)
            values (private.new_guest_link_code(), p_request_id, v_page)
            on conflict (request_id, page) do nothing;
        exception when unique_violation then
          null; -- The new code was already taken: draw another.
        end;
      end if;
    end loop;
    v_codes := v_codes || jsonb_build_object(v_page, v_code);
  end loop;
  return v_codes;
end;
$$;

-- The guest's: which request and page a code opens, or no row.
create function guest_feedback_api.read_guest_link(p_code text)
returns table(request_id uuid, page text)
language sql stable security definer
set search_path = ''
as $$
  select g.request_id, g.page from public.guest_links g
  where p_code ~ '^[23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz]{10}$'
    and g.code = p_code;
$$;

create function public.open_guest_link(p_code text)
returns table(request_id uuid, page text)
language sql stable
set search_path = ''
as $$ select * from guest_feedback_api.read_guest_link(p_code); $$;

revoke all on function private.new_guest_link_code() from public, anon, authenticated;
revoke all on function public.guest_link_codes(uuid, text[]) from public, anon, authenticated;
grant execute on function public.guest_link_codes(uuid, text[]) to service_role;
revoke all on function guest_feedback_api.read_guest_link(text) from public;
revoke all on function public.open_guest_link(text) from public;
grant execute on function guest_feedback_api.read_guest_link(text) to anon, authenticated;
grant execute on function public.open_guest_link(text) to anon, authenticated;

notify pgrst, 'reload schema';
