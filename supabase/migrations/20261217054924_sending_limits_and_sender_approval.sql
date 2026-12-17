-- Before sign-up opens to strangers: what one account may send to guests, and
-- in whose name.
--
--   1. A host's own wording and property names carry no web address, email
--      address or phone number, and the review link is a Google page.
--   2. Texts go out under a sender name only once ReviewSail approved that name
--      for that property (sender_approvals). Until then the sender is
--      "ReviewSail"; process-reviews decides that from the row here.
--   3. Texts need an active plan, and each account has limits (guest_sends).
--      A text over the limit is refused as 'channel_disabled', which every
--      version of process-reviews reads as "try email instead".
--   4. ReviewSail is emailed (operator_notices, sent by owner-feedback-alerts)
--      about a sender name to approve, a Google link another account already
--      uses, and an account at its limit. Hosts are never told about the second.
--
-- For ReviewSail, in the SQL editor:
--   select private.decide_sender_name('<property id>', '<sender>', '<property name>', true);
--   insert into private.account_limits (account_id, texts_per_day) values ('<account id>', 40)
--     on conflict (account_id) do update set texts_per_day = excluded.texts_per_day;

-- 1. What a host may write -----------------------------------------------------

-- Twin of hasContactDetails in process-reviews/contentRules.ts. Both run the
-- cases in src/lib/contentRuleCases.ts; change them together.
create function public.has_contact_details(p_text text) returns boolean
language plpgsql immutable security invoker set search_path = '' as $$
declare
  v_plain text := regexp_replace(normalize(coalesce(p_text, ''), NFKC),
    '[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff]', '', 'g');
  v_filled text;
  v_words text;
begin
  v_plain := replace(v_plain, U&'\3002', '.');
  -- With the details ReviewSail fills in left out, and again with a word there.
  foreach v_filled in array array['', 'xx'] loop
    v_words := regexp_replace(v_plain, '\{(?:firstName|lastName|locationName|question|reviewLink|stopLink)\}', v_filled, 'g');
    v_words := regexp_replace(v_words, '(?<![a-z0-9])t\.ex(?![a-z0-9])', 'tex', 'gi');
    if v_words ~* ('://|https?:|[^[:space:].]\.[a-z\u00c0-\u024f\u0370-\u1fff\u3040-\ud7ff]{2,}'
        || '|[^[:space:]@]@[^[:space:]@]|[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}') then
      return true;
    end if;
    -- Dates and times with dots are not phone numbers.
    v_words := regexp_replace(v_words, '(?<![0-9])20[0-9][0-9]-[01][0-9]-[0-3][0-9](?![0-9])', 'date', 'g');
    v_words := regexp_replace(v_words, '(?<![0-9])[0-3]?[0-9]([./-])[01]?[0-9]\1 ?20[0-9][0-9](?![0-9])', 'date', 'g');
    v_words := regexp_replace(v_words, '(?<![0-9.])(?:[01]?[0-9]|2[0-3])\.[0-5][0-9] ?[-\u2013] ?(?:[01]?[0-9]|2[0-3])\.[0-5][0-9](?![0-9]|\.[0-9])', 'time', 'g');
    if v_words ~ '(?:[0-9][[:space:]().+/\u2010-\u2015-]*){7,}' then
      return true;
    end if;
  end loop;
  return false;
end;
$$;

-- Was: any https address. Twin of googleReviewUrl in contentRules.ts.
create or replace function public.has_review_link(p_url text) returns boolean
language sql immutable security invoker set search_path = '' as $$
  select coalesce(
    btrim(p_url) ~* ('^https://(?:g\.page/[^?#]+|maps\.app\.goo\.gl/[^?#]+|goo\.gl/maps/[^?#]+|g\.co/kgs/[^?#]+|search\.google\.com/local/[^?#]+'
      || '|maps\.google\.(?:com|se|no|dk|fi|is|de|nl|be|fr|es|pt|it|at|ch|ie|pl|cz|ee|lv|lt|gr|hr|ca|co\.uk|co\.nz|com\.au)(?:/(?:maps(?:/(?!d(?:[/?#]|$)|%)[^?#]*)?)?)?'
      || '|(?:www\.)?google\.(?:com|se|no|dk|fi|is|de|nl|be|fr|es|pt|it|at|ch|ie|pl|cz|ee|lv|lt|gr|hr|ca|co\.uk|co\.nz|com\.au)/(?:maps(?:/(?!d(?:[/?#]|$)|%)[^?#]*)?|local/[^?#]+|search))(?:[?#].*)?$')
    -- Ways out to another site: a path that climbs, and "I'm feeling lucky".
    and btrim(p_url) !~* '[[:space:]\\\u00a0\u1680\u2000-\u200f\u2028-\u202f\u205f-\u206f\u3000\ufeff]|^[^?#]*(?:\.\.|%2e|%5c)|[?&](?:[^=&#]*%|btni)', false);
$$;

-- The constraints below run these as whoever saves the row.
revoke all on function public.has_contact_details(text), public.has_review_link(text) from public, anon;
grant execute on function public.has_contact_details(text), public.has_review_link(text) to authenticated, service_role;

alter table public.message_templates
  add constraint message_templates_no_contact_details check (not public.has_contact_details(template_text)),
  add constraint message_templates_length check (length(template_text) <= case when type = 'email' then 2000 else 320 end);
alter table public.locations
  add constraint locations_name_no_contact_details check (not public.has_contact_details(name)),
  add constraint locations_name_length check (length(name) <= 80),
  add constraint locations_google_link check (
    google_place_url is null or btrim(google_place_url) = '' or public.has_review_link(google_place_url));

-- 2. Sender names ---------------------------------------------------------------

create table public.sender_approvals (
  location_id uuid primary key references public.locations(id) on delete cascade,
  -- What was asked for: an approval holds for exactly this pair.
  sender_name text not null,
  property_name text not null,
  state text not null default 'waiting' check (state in ('waiting', 'approved', 'refused')),
  requested_at timestamptz not null default now(),
  decided_at timestamptz
);
comment on table public.sender_approvals is
  'Sender names for texts, approved by ReviewSail per property. Written only by the trigger on locations and private.decide_sender_name; hosts can read their own.';
alter table public.sender_approvals enable row level security;
revoke all on public.sender_approvals from public, anon, authenticated, service_role;
grant select on public.sender_approvals to authenticated, service_role;
create policy "Members can view their own sender approvals" on public.sender_approvals
  for select to authenticated using (exists (
    select 1 from public.locations l
    where l.id = sender_approvals.location_id and l.account_id = (select public.get_current_account_id())));

-- The host testing ReviewSail now keeps the sender name in use.
insert into public.sender_approvals (location_id, sender_name, property_name, state, decided_at)
select l.id, l.sms_sender_name, l.name, 'approved', now()
from public.locations l join public.accounts a on a.id = l.account_id
where l.sms_sender_name is not null and a.subscription_status = 'active';

-- 3. Limits ---------------------------------------------------------------------

-- Null means the plan's own limit.
create table private.account_limits (
  account_id uuid primary key references public.accounts(id) on delete cascade,
  emails_per_day integer check (emails_per_day >= 0),
  texts_per_day integer check (texts_per_day >= 0),
  texts_per_month integer check (texts_per_month >= 0)
);

-- Counted apart from message_send_attempts, which a host empties by deleting
-- the stay. No addresses and no wording. Rows older than 31 days are dropped.
create table private.guest_sends (
  claim_token uuid primary key,
  account_id uuid not null references public.accounts(id) on delete cascade,
  channel text not null check (channel in ('email', 'sms')),
  claimed_at timestamptz not null default now()
);
create index guest_sends_account_idx on private.guest_sends (account_id, channel, claimed_at);

insert into private.guest_sends (claim_token, account_id, channel, claimed_at)
select m.claim_token, l.account_id, m.channel, m.started_at
from public.message_send_attempts m
join public.orders o on o.id = m.order_id
join public.locations l on l.id = o.location_id
where m.state <> 'rejected' and m.started_at > now() - interval '31 days';

create table private.operator_notices (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('sender_name', 'same_review_link', 'limit_reached')),
  account_id uuid not null references public.accounts(id) on delete cascade,
  -- No foreign key: deleting the property must not reset how many were sent.
  location_id uuid,
  detail text not null default '',
  state text not null default 'waiting' check (state in ('waiting', 'sent')),
  created_at timestamptz not null default now(),
  attempts integer not null default 0,
  claim_token uuid,
  claimed_at timestamptz,
  last_sent_at timestamptz,
  unique nulls not distinct (kind, account_id, location_id, detail)
);

alter table private.account_limits enable row level security;
alter table private.guest_sends enable row level security;
alter table private.operator_notices enable row level security;
revoke all on private.account_limits, private.guest_sends, private.operator_notices
  from public, anon, authenticated, service_role;

-- What an account may send and has sent. 24 hours and 30 days back from now.
create function private.sending_limits(p_account_id uuid)
returns table (emails_per_day integer, texts_per_day integer, texts_per_month integer,
  emails_today integer, texts_today integer, texts_this_month integer)
language sql stable security definer set search_path = '' as $$
  select
    case a.subscription_status when 'active' then coalesce(x.emails_per_day, 100)
      when 'trialing' then coalesce(x.emails_per_day, 30)
      -- No plan: the owner's own test emails (claim_message_send).
      else 3 end,
    case when a.subscription_status = 'active' then coalesce(x.texts_per_day, 20) else 0 end,
    case when a.subscription_status = 'active' then coalesce(x.texts_per_month, 150) else 0 end,
    (select count(*)::integer from private.guest_sends s where s.account_id = a.id and s.channel = 'email' and s.claimed_at > now() - interval '24 hours'),
    (select count(*)::integer from private.guest_sends s where s.account_id = a.id and s.channel = 'sms' and s.claimed_at > now() - interval '24 hours'),
    (select count(*)::integer from private.guest_sends s where s.account_id = a.id and s.channel = 'sms' and s.claimed_at > now() - interval '30 days')
  from public.accounts a left join private.account_limits x on x.account_id = a.id
  where a.id = p_account_id;
$$;

-- Why this account can't send one more on this channel now, or null.
create function private.send_limit_reached(p_account_id uuid, p_channel text) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when p_channel = 'email' and l.emails_today >= l.emails_per_day then 'emails_today'
    when p_channel = 'sms' and not exists (select 1 from public.accounts a
      where a.id = p_account_id and a.subscription_status = 'active') then 'texts_need_paid_plan'
    when p_channel = 'sms' and l.texts_this_month >= l.texts_per_month then 'texts_month'
    when p_channel = 'sms' and l.texts_today >= l.texts_per_day then 'texts_today'
  end
  from private.sending_limits(p_account_id) l;
$$;

-- Takes one send from the account's limits, or says why not. The lock makes
-- two sends claimed at the same moment count one after the other; it is always
-- the last one claim_message_send takes.
create function private.count_guest_send(p_account_id uuid, p_channel text, p_claim_token uuid) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_reached text;
begin
  perform pg_advisory_xact_lock(hashtextextended('account-sends:' || p_account_id, 0));
  v_reached := private.send_limit_reached(p_account_id, p_channel);
  if v_reached is null then
    delete from private.guest_sends where account_id = p_account_id and claimed_at < now() - interval '31 days';
    insert into private.guest_sends (claim_token, account_id, channel) values (p_claim_token, p_account_id, p_channel);
  elsif v_reached <> 'texts_need_paid_plan'
      and exists (select 1 from public.accounts a where a.id = p_account_id and a.subscription_status in ('active', 'trialing')) then
    insert into private.operator_notices as n (kind, account_id, detail) values ('limit_reached', p_account_id, v_reached)
    on conflict (kind, account_id, location_id, detail) do update
      set state = 'waiting', attempts = 0, claimed_at = null
      where n.state = 'sent'
        and n.last_sent_at < now() - case when n.detail = 'texts_month' then interval '7 days' else interval '24 hours' end;
  end if;
  return v_reached;
end;
$$;

-- A send the provider refused never went out, so it isn't counted.
create function private.uncount_refused_send() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from private.guest_sends where claim_token = new.claim_token;
  return null;
end;
$$;
create trigger uncount_refused_send after update of state on public.message_send_attempts
  for each row when (new.state = 'rejected' and old.state is distinct from 'rejected')
  execute function private.uncount_refused_send();

-- For the host's own notice in the app.
create function public.my_sending_limits() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'emailsToday', l.emails_today, 'emailsPerDay', l.emails_per_day,
    'textsToday', l.texts_today, 'textsPerDay', l.texts_per_day,
    'textsThisMonth', l.texts_this_month, 'textsPerMonth', l.texts_per_month)
  from private.sending_limits(public.get_current_account_id()) l;
$$;

-- 4. What ReviewSail is told ------------------------------------------------------

-- The place a Google link leads to, so two spellings of one link compare equal.
-- Null when the link names no particular place. A short link and a long one for
-- the same place can't be matched without asking Google.
create function private.review_link_key(p_url text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v text := btrim(coalesce(p_url, ''));
  v_found text;
begin
  v_found := (regexp_match(v, '[?&#](?:query_)?place_?id=([^&#]+)', 'i'))[1];
  if v_found is not null then return 'place:' || v_found; end if;
  v_found := (regexp_match(v, '[?&]cid=([0-9]{1,20})(?![0-9])', 'i'))[1];
  if v_found is not null then return 'cid:' || v_found; end if;
  -- The same number in hexadecimal, as Maps and Search write it.
  v_found := (regexp_match(v, '0x[0-9a-f]+(?::|%3a)0x([0-9a-f]{1,16})(?![0-9a-f])', 'i'))[1];
  if v_found is not null then
    return 'cid:' || (select case when n < 0 then n::numeric + 18446744073709551616 else n::numeric end
      from (select ('x' || lpad(v_found, 16, '0'))::bit(64)::bigint as n) h);
  end if;
  v := regexp_replace(v, '^https://(?:www\.)?', '', 'i');
  if v ~* '^(?:g\.page|maps\.app\.goo\.gl|goo\.gl|g\.co)/' then
    v := regexp_replace(regexp_replace(v, '[?#].*$', ''), '(?:/review)?/*$', '', 'i');
    return 'link:' || lower(split_part(v, '/', 1)) || substr(v, length(split_part(v, '/', 1)) + 1);
  end if;
  return case when v ~* '^[^/]+/(?:maps/place/|search\?|local/)' then 'link:' || regexp_replace(v, '#.*$', '') end;
end;
$$;

create function private.watch_property() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_key text;
begin
  if new.sms_sender_name is null then
    delete from public.sender_approvals where location_id = new.id;
  else
    insert into public.sender_approvals as s (location_id, sender_name, property_name)
      values (new.id, new.sms_sender_name, new.name)
    on conflict (location_id) do update
      set sender_name = excluded.sender_name, property_name = excluded.property_name,
          state = 'waiting', requested_at = now(), decided_at = null
      where (s.sender_name, s.property_name) is distinct from (excluded.sender_name, excluded.property_name);
    if found then
      -- Clearing the token: an email on its way about the old name is not about this one.
      insert into private.operator_notices (kind, account_id, location_id) values ('sender_name', new.account_id, new.id)
      on conflict (kind, account_id, location_id, detail) do update
        set state = 'waiting', attempts = 0, claim_token = null, claimed_at = null;
    end if;
  end if;

  if tg_op = 'INSERT' or new.google_place_url is distinct from old.google_place_url then
    v_key := private.review_link_key(new.google_place_url);
    if v_key is not null and exists (select 1 from public.locations o
        where o.account_id <> new.account_id and private.review_link_key(o.google_place_url) = v_key) then
      insert into private.operator_notices (kind, account_id, location_id, detail)
        values ('same_review_link', new.account_id, new.id, v_key)
      on conflict (kind, account_id, location_id, detail) do nothing;
    end if;
  end if;
  return null;
end;
$$;
create trigger watch_property_insert after insert on public.locations
  for each row execute function private.watch_property();
create trigger watch_property_update after update of name, sms_sender_name, google_place_url on public.locations
  for each row execute function private.watch_property();

-- ReviewSail's answer. Names the request in full, so a name changed in the
-- meantime is never approved by mistake. Also takes an approval back.
create function private.decide_sender_name(p_location_id uuid, p_sender_name text, p_property_name text, p_approve boolean)
returns text language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_state text := case when p_approve then 'approved' when p_approve is false then 'refused' end;
begin
  update public.sender_approvals set state = v_state, decided_at = now()
    where location_id = p_location_id and sender_name = p_sender_name and property_name = p_property_name;
  if not found then
    raise exception 'No request for sender "%" at "%" on this property. Check what it asks for now.', p_sender_name, p_property_name;
  end if;
  return v_state;
end;
$$;

-- The next notice to email, or null. One at a time, still true when it is
-- claimed, and a limited number: 5 a day about one account and 30 in all.
create function public.claim_operator_notice_v1() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  n private.operator_notices;
  v_email text;
  v_token uuid := gen_random_uuid();
begin
  select nullif(btrim(h.alert_email), '') into v_email from private.sending_health h where h.singleton;
  if v_email is null or (select count(*) from private.operator_notices s where s.last_sent_at > now() - interval '24 hours') >= 30 then
    return null;
  end if;
  select w.* into n from private.operator_notices w
    join public.accounts a on a.id = w.account_id
    left join public.locations l on l.id = w.location_id
    left join public.sender_approvals s on s.location_id = w.location_id
    where w.state = 'waiting'
      -- Again after 5 minutes when an email failed, and less often after five failures.
      and (w.claimed_at is null or w.claimed_at < now() - case when w.attempts < 5 then interval '5 minutes' else interval '6 hours' end)
      and (w.last_sent_at is null or w.last_sent_at < now() - interval '1 hour')
      and (select count(*) from private.operator_notices d
        where d.account_id = w.account_id and d.last_sent_at > now() - interval '24 hours') < 5
      and case w.kind
        when 'sender_name' then a.subscription_status = 'active' and s.state = 'waiting'
        when 'same_review_link' then private.review_link_key(l.google_place_url) = w.detail
          and exists (select 1 from public.locations o where o.account_id <> w.account_id
            and private.review_link_key(o.google_place_url) = w.detail)
        else true end
    order by w.kind = 'sender_name' desc, w.created_at
    limit 1 for update of w skip locked;
  if not found then return null; end if;
  update private.operator_notices set claim_token = v_token, claimed_at = now(), attempts = attempts + 1 where id = n.id;

  return (select jsonb_strip_nulls(jsonb_build_object(
      'token', v_token, 'email', v_email, 'kind', n.kind,
      -- The same for every attempt at one notice, and new when it is asked again.
      'key', md5(concat_ws('/', n.id, n.last_sent_at, case when n.kind = 'sender_name' then s.requested_at end)),
      'hostEmail', private.host_email(a.id), 'accountId', a.id,
      'property', l.name, 'locationId', l.id,
      'sender', case when n.kind = 'sender_name' then s.sender_name end,
      'limit', case when n.kind = 'limit_reached' then n.detail end,
      'others', case when n.kind = 'same_review_link' then (
        select jsonb_agg(jsonb_build_object('property', o.name, 'hostEmail', private.host_email(o.account_id)) order by o.name)
        from (select o.name, o.account_id from public.locations o where o.account_id <> n.account_id
          and private.review_link_key(o.google_place_url) = n.detail order by o.name limit 5) o) end))
    from public.accounts a
    left join public.locations l on l.id = n.location_id
    left join public.sender_approvals s on s.location_id = n.location_id
    where a.id = n.account_id);
end;
$$;

create function private.host_email(p_account_id uuid) returns text
language sql stable set search_path = '' as $$
  select u.email from public.users u where u.account_id = p_account_id and u.email is not null
  order by u.role = 'admin' desc, u.created_at, u.id limit 1;
$$;

create function public.finish_operator_notice_v1(p_token uuid, p_sent boolean) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
begin
  update private.operator_notices
     set state = case when p_sent then 'sent' else state end,
         last_sent_at = case when p_sent then now() else last_sent_at end,
         claim_token = null
   where claim_token = p_token;
  return found;
end;
$$;

revoke all on function private.sending_limits(uuid), private.send_limit_reached(uuid, text),
  private.count_guest_send(uuid, text, uuid), private.uncount_refused_send(), private.review_link_key(text),
  private.watch_property(), private.decide_sender_name(uuid, text, text, boolean), private.host_email(uuid),
  public.my_sending_limits(), public.claim_operator_notice_v1(), public.finish_operator_notice_v1(uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.my_sending_limits() to authenticated;
grant execute on function private.send_limit_reached(uuid, text), private.count_guest_send(uuid, text, uuid),
  public.claim_operator_notice_v1(), public.finish_operator_notice_v1(uuid, boolean) to service_role;

-- 5. Sending ----------------------------------------------------------------------

-- claim_message_send as of 20261209135553, with the limits added as its last
-- check. The three test emails a day without a plan are now counted there too,
-- so deleting the test stay no longer gives them back.
create or replace function public.claim_message_send(p_order_id uuid, p_request_id uuid, p_phase text, p_channel text, p_claim_token uuid, p_destination text, p_manual boolean default false)
 returns jsonb
 language plpgsql
 set search_path to ''
as $function$
declare
  v_order record;
  v_request record;
  v_location record;
  v_customer record;
  v_attempt record;
  v_event text;
  v_google boolean;
  v_timezone text;
  v_e164 text;
  v_email text;
  v_plan boolean;
  v_reached text;
begin
  if p_phase not in ('initial','reminder','midstay','arrival') or p_channel not in ('email','sms')
     or p_phase is null or p_channel is null or p_claim_token is null then
    raise exception 'Invalid sending key' using errcode = '22023';
  end if;
  select o.location_id,o.customer_id,o.source,o.midstay_sent into v_order
    from public.orders o where o.id=p_order_id for update;
  if not found then return jsonb_build_object('claimed',false,'reason','not_eligible'); end if;
  select r.status,r.sent_at into v_request from public.review_requests r
    where r.id=p_request_id and r.order_id=p_order_id for update;
  if not found then return jsonb_build_object('claimed',false,'reason','not_eligible'); end if;
  select public.has_review_link(l.google_place_url),l.timezone into v_google,v_timezone
    from public.locations l where l.id=v_order.location_id;
  if not coalesce(v_request.status in ('pending','sent')
      or (p_phase='reminder' and v_google and v_request.status in ('clicked','private_feedback')), false) then
    return jsonb_build_object('claimed',false,'reason','not_eligible');
  end if;
  if not public.message_send_is_due(p_order_id,p_phase,statement_timestamp(),p_manual) then
    return jsonb_build_object('claimed',false,'reason','not_eligible');
  end if;
  select l.account_id,l.enable_email,l.enable_sms,l.checkin_schedule into v_location from public.locations l where l.id=v_order.location_id;
  select c.account_id,c.email,c.phone into v_customer from public.customers c where c.id=v_order.customer_id;
  if v_customer.account_id is distinct from v_location.account_id
     or (v_order.source='reviewsail_test' and (p_manual is not true or p_phase<>'initial')) then
    return jsonb_build_object('claimed',false,'reason','not_eligible');
  end if;
  v_plan := exists (select 1 from public.accounts a where a.id=v_location.account_id
                    and a.subscription_status in ('active','trialing'));
  if not v_plan then
    -- No plan: only the owner's own test email, a few times a day (counted below).
    if not (v_order.source='reviewsail_test' and p_manual is true and p_phase='initial' and p_channel='email'
        and exists (select 1 from public.users u where u.account_id=v_location.account_id
                    and nullif(lower(btrim(u.email)),'') = lower(btrim(p_destination)))) then
      return jsonb_build_object('claimed',false,'reason','not_eligible');
    end if;
  end if;
  -- Check live channel settings and suppression again, after candidate selection.
  if exists (select 1 from public.opt_outs oo
             where lower(btrim(oo.email))=lower(btrim(v_customer.email))) then
    return jsonb_build_object('claimed',false,'reason','not_eligible');
  end if;
  v_e164 := public.phone_e164(v_customer.phone, v_timezone);
  if p_channel='email' then
    if v_location.enable_email=false or nullif(btrim(v_customer.email),'') is null
       or p_destination is distinct from btrim(v_customer.email) then
      return jsonb_build_object('claimed',false,'reason','not_eligible');
    end if;
  else
    if v_location.enable_sms=false or nullif(btrim(v_customer.phone),'') is null
       or p_destination is distinct from btrim(v_customer.phone)
       or not public.can_text_number(v_e164)
       or exists (select 1 from public.opt_outs oo where
         regexp_replace(oo.phone,'[^0-9]','','g') in (regexp_replace(v_customer.phone,'[^0-9]','','g'),
                                                     regexp_replace(coalesce(v_e164,''),'[^0-9]','','g'))) then
      return jsonb_build_object('claimed',false,'reason','not_eligible');
    end if;
  end if;

  select a.state,a.provider_id,a.delivery_status,a.reason into v_attempt from public.message_send_attempts a
    where a.order_id=p_order_id and a.phase=p_phase and a.channel=p_channel;
  if found then
    -- Skipped earlier because this guest already had this message that day.
    if v_attempt.state='rejected' and v_attempt.reason='same_message_sent_recently' then
      return jsonb_build_object('claimed',false,'reason','duplicate_recent');
    end if;
    -- Accepted, then reported undelivered: the caller may use the other channel.
    if v_attempt.state='accepted' and v_attempt.delivery_status in ('undelivered','failed') then
      return jsonb_build_object('claimed',false,'state',v_attempt.state,'reason','delivery_failed');
    end if;
    return jsonb_build_object('claimed',false,'state',v_attempt.state,
      'providerId',v_attempt.provider_id,'reason',case when v_attempt.state='accepted'
        then 'already_accepted' else 'previous_attempt_requires_review' end);
  end if;
  -- One message, one channel. The other channel may follow only when the first
  -- certainly did not reach the guest. The order lock covers concurrent workers.
  if exists (select 1 from public.message_send_attempts a where a.order_id=p_order_id and a.phase=p_phase
       and a.channel<>p_channel and not (a.state='rejected' or coalesce(a.delivery_status,'') in ('undelivered','failed'))) then
    return jsonb_build_object('claimed',false,'reason','another_channel_attempted');
  end if;
  -- Never resend historical records with no trustworthy per-channel evidence.
  -- Check all requests for the stay, including a recreated/duplicate request.
  v_event := case p_phase when 'initial' then 'sent' when 'reminder' then 'reminder_sent' when 'midstay' then 'midstay_checkin' end;
  if not exists (select 1 from public.message_send_attempts a where a.order_id=p_order_id and a.phase=p_phase)
     and ((p_phase='initial' and exists (select 1 from public.review_requests r
              where r.order_id=p_order_id and (r.sent_at is not null or r.status='sent')))
       or (p_phase='midstay' and v_order.midstay_sent)
       or exists (select 1 from public.message_events e join public.review_requests r on r.id=e.request_id
                  where r.order_id=p_order_id and e.event_type=v_event)) then
    return jsonb_build_object('claimed',false,'reason','historical_send_requires_review');
  end if;
  if p_phase='reminder' and (v_request.sent_at is null
      or exists (select 1 from public.message_events e join public.review_requests r on r.id=e.request_id
                 where r.order_id=p_order_id and e.event_type='clicked')
      or case when v_google
        then coalesce(public.property_day(v_request.sent_at,v_timezone) >= public.property_day(statement_timestamp(),v_timezone), true)
        else v_request.status<>'sent' or v_request.sent_at >= now()-interval '3 days' end) then
    return jsonb_build_object('claimed',false,'reason','not_eligible');
  end if;
  -- The same message never reaches the same guest twice within a day, even for
  -- two stays. Locks per address serialise claims for one guest across stays
  -- (always email before phone, so two claims cannot wait on each other).
  if p_manual is not true then
    v_email := nullif(lower(btrim(v_customer.email)),'');
    if v_email is not null then
      perform pg_advisory_xact_lock(hashtextextended('guest-email:'||v_email,0));
    end if;
    if v_e164 is not null then
      perform pg_advisory_xact_lock(hashtextextended('guest-phone:'||v_e164,0));
    end if;
    if exists (select 1 from public.message_send_attempts a
        join public.orders o2 on o2.id=a.order_id
        join public.locations l2 on l2.id=o2.location_id
        join public.customers c2 on c2.id=o2.customer_id
      where a.order_id<>p_order_id and a.phase=p_phase
        and l2.account_id=v_location.account_id
        and o2.source is distinct from 'reviewsail_test'
        and a.started_at > statement_timestamp()-interval '20 hours'
        and not (a.state='rejected' or coalesce(a.delivery_status,'') in ('undelivered','failed'))
        and ((v_email is not null and lower(btrim(c2.email))=v_email)
          or (v_e164 is not null and public.phone_e164(c2.phone,l2.timezone)=v_e164))) then
      insert into public.message_send_attempts(order_id,request_id,phase,channel,claim_token,state,reason,finished_at)
        select p_order_id,p_request_id,p_phase,ch,gen_random_uuid(),'rejected','same_message_sent_recently',statement_timestamp()
        from unnest(array['email','sms']) as ch
        on conflict (order_id,phase,channel) do nothing;
      return jsonb_build_object('claimed',false,'reason','duplicate_recent');
    end if;
  end if;
  -- Last, so nothing refused above is counted. A refusal leaves no attempt: an
  -- email over the limit goes when there is room again, if it is still due.
  v_reached := private.count_guest_send(v_location.account_id,p_channel,p_claim_token);
  if v_reached is not null then
    return jsonb_build_object('claimed',false,'detail',v_reached,'reason',
      case when p_channel='sms' then 'channel_disabled' when v_plan then 'send_limit' else 'test_limit' end);
  end if;
  insert into public.message_send_attempts(order_id,request_id,phase,channel,claim_token)
    values(p_order_id,p_request_id,p_phase,p_channel,p_claim_token)
    on conflict (order_id,phase,channel) do nothing;
  return jsonb_build_object('claimed',found);
end;
$function$;

-- select_due_guest_messages as of 20261210003734, with "room" added: no text
-- for a trial account, and no places for an account at its limit.
CREATE OR REPLACE FUNCTION public.select_due_guest_messages(p_phase text, p_email_ready boolean, p_sms_ready boolean, p_limit integer DEFAULT 50, p_at timestamp with time zone DEFAULT now(), p_location_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(request_id uuid, order_id uuid)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with room as materialized (
    -- An account at a limit takes no places in the hourly batch. The list of one
    -- property's coming messages (p_location_id) is not about limits today.
    select a.id as account_id,
      p_location_id is not null or private.send_limit_reached(a.id,'email') is null as email,
      a.subscription_status='active' and (p_location_id is not null or private.send_limit_reached(a.id,'sms') is null) as sms
    from public.accounts a where a.subscription_status in ('active','trialing')
  ), eligible as (
    select r.id as request_id,o.id as order_id,l.account_id,a.email as email_room,a.sms as sms_room,
      case when p_phase in ('midstay','arrival') then o.checkin_date else o.checkout_date end as stay_date,
      -- Accepted, then reported undelivered (a text) or bounced (an email).
      exists (select 1 from public.message_send_attempts m where m.order_id=o.id and m.phase=p_phase
        and m.state='accepted' and m.delivery_status in ('undelivered','failed')) as delivery_failed,
      public.phone_e164(c.phone,l.timezone) as e164,
      c.email, c.phone, l.enable_email, l.enable_sms, l.checkin_schedule, r.status, r.sent_at,
      o.midstay_sent, l.google_place_url, l.timezone
    from public.review_requests r
    join public.orders o on o.id=r.order_id
    join public.locations l on l.id=o.location_id
    join room a on a.account_id=l.account_id
    join public.customers c on c.id=o.customer_id and c.account_id=l.account_id
    where o.status='completed' and o.source is distinct from 'reviewsail_test'
      and (p_location_id is null or l.id=p_location_id)
      and ((p_phase in ('initial','reminder') and o.checkout_date between p_at-interval '16 days' and p_at+interval '2 days')
        or (p_phase in ('midstay','arrival') and o.checkin_date between p_at-interval '10 days' and p_at+interval '2 days'))
      and public.message_send_is_due(o.id,p_phase,p_at,false)
      and not exists (select 1 from public.opt_outs oo where lower(btrim(oo.email))=lower(btrim(c.email)))
  ), due as (
    select e.* from eligible e
    where ((p_phase='initial' and ((e.status='pending' and e.sent_at is null) or (e.status='sent' and e.delivery_failed)))
        or (p_phase='reminder' and case when public.has_review_link(e.google_place_url)
              -- Every guest, whatever they rated or wrote, from the morning after the first message.
              then e.status in ('sent','clicked','private_feedback')
                and public.property_day(e.sent_at,e.timezone) < public.property_day(p_at,e.timezone)
              else e.status='sent' and e.sent_at < p_at-interval '72 hours' end)
        or (p_phase='arrival' and e.status='pending')
        or (p_phase='midstay' and e.status in ('pending','sent') and (e.midstay_sent is not true or e.delivery_failed)))
      -- One channel per message: nothing more once one may have reached the guest.
      and not exists (select 1 from public.message_send_attempts m where m.order_id=e.order_id and m.phase=p_phase
        and not (m.state='rejected' or coalesce(m.delivery_status,'') in ('undelivered','failed')))
      and (e.delivery_failed or not exists (
        select 1 from public.message_events ev join public.review_requests er on er.id=ev.request_id
        where er.order_id=e.order_id and (ev.event_type=case p_phase when 'initial' then 'sent'
          when 'reminder' then 'reminder_sent' when 'midstay' then 'midstay_checkin' end
          -- With a link, "clicked" is a Google tap: they are not reminded.
          or (p_phase='reminder' and ev.event_type='clicked'))
      ))
      and (e.delivery_failed or not (p_phase='initial' and exists (select 1 from public.review_requests sr
        where sr.order_id=e.order_id and (sr.sent_at is not null or sr.status='sent'))))
      and (
        (p_email_ready is true and e.email_room and e.enable_email is distinct from false and nullif(btrim(e.email),'') is not null
          and not exists (select 1 from public.message_send_attempts m where m.order_id=e.order_id and m.phase=p_phase and m.channel='email'))
        or
        (p_sms_ready is true and e.sms_room and e.enable_sms is distinct from false and public.can_text_number(e.e164)
          and not exists (select 1 from public.opt_outs oo where regexp_replace(oo.phone,'[^0-9]','','g')
            in (regexp_replace(e.phone,'[^0-9]','','g'), regexp_replace(e.e164,'[^0-9]','','g')))
          and not exists (select 1 from public.message_send_attempts m where m.order_id=e.order_id and m.phase=p_phase and m.channel='sms'))
      )
  ), one_per_stay as (
    select distinct on (d.order_id) d.request_id,d.order_id,d.account_id,d.stay_date
    from due d order by d.order_id,d.request_id
  ), fair as (
    select f.request_id,f.order_id,f.account_id,f.stay_date,
      row_number() over (partition by f.account_id order by f.stay_date,f.order_id) as account_rank
    from one_per_stay f
  )
  select f.request_id,f.order_id from fair f
  order by f.account_rank,f.stay_date,f.account_id,f.order_id
  limit greatest(0,least(coalesce(p_limit,50),50));
$function$;
