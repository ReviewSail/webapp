-- Let people name themselves and their business (owner approved, 2026-12-11).
--
-- Signup names every account 'My Account' and every person 'New Member'
-- (handle_new_auth_user), and nothing let anyone change either: accounts has
-- no UPDATE policy, and staff can't update their own users row. So team
-- invites read "Join My Account on ReviewSail" and the Team list shows
-- "New Member" for everyone.
--
-- authenticated holds UPDATE on every column of both tables, so an UPDATE
-- policy would also open billing columns and role. Each name gets one narrow
-- function instead:
--   set_my_name(text)        any member, their own users.full_name only
--   set_business_name(text)  administrators, their own accounts.name only
--
-- Both trim the name and turn runs of whitespace (line breaks included) into
-- one space, and allow at most 80 characters. An empty personal name is
-- stored as NULL; a business name can't be empty (accounts.name is NOT NULL).
--
-- Renaming an account fires advance_billing_revision like any accounts
-- update. A Stripe webhook racing it sees a revision conflict, re-reads and
-- retries, as it does for any concurrent change.

CREATE OR REPLACE FUNCTION public.set_my_name(p_name text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_name    text := nullif(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), '');
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  IF char_length(v_name) > 80 THEN
    RAISE EXCEPTION 'name_too_long';
  END IF;

  UPDATE public.users SET full_name = v_name WHERE id = v_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_a_member';
  END IF;

  RETURN v_name;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_business_name(p_name text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_account uuid;
  v_role    text;
  v_name    text := nullif(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), '');
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  SELECT account_id, role INTO v_account, v_role FROM public.users WHERE id = v_user_id;
  IF v_account IS NULL OR v_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'not_admin';
  END IF;

  IF v_name IS NULL THEN
    RAISE EXCEPTION 'name_required';
  END IF;

  IF char_length(v_name) > 80 THEN
    RAISE EXCEPTION 'name_too_long';
  END IF;

  UPDATE public.accounts SET name = v_name WHERE id = v_account;

  RETURN v_name;
END;
$$;

REVOKE ALL ON FUNCTION public.set_my_name(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_business_name(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_my_name(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_business_name(text) TO authenticated, service_role;
