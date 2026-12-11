-- Teammates come with the plan, free trial included (owner's decision,
-- 2026-12-11). invite-team-member refuses to send an invite unless the
-- inviting account is 'active' or 'trialing'; this makes joining refuse too,
-- so an invite sent before a plan lapsed, or an invitations row an admin
-- wrote directly, can't be used while the plan is off.
--
-- People already on a team keep their access when a plan lapses: the owner
-- chose to block only new invites and new joins.
--
-- The body is production's accept_invitation() as of 2026-12-11 (identical to
-- legacy migration 0027), with one check added after the email match. The
-- invitation stays pending when it is refused, so the same link works again
-- once the plan is back, until it expires.
CREATE OR REPLACE FUNCTION public.accept_invitation(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_invitation   public.invitations%ROWTYPE;
  v_user_id      uuid := auth.uid();
  v_user_email   text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_old_account  uuid;
  v_member_count integer;
  v_data_count   integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  SELECT * INTO v_invitation
  FROM public.invitations
  WHERE token = p_token
    AND status = 'pending'
    AND expires_at > now()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'invite_invalid';
  END IF;

  -- A leaked link is useless to anyone but the addressee.
  IF lower(v_invitation.email) <> v_user_email THEN
    RAISE EXCEPTION 'invite_email_mismatch';
  END IF;

  -- Joining a team needs the inviting account's plan or free trial.
  IF NOT EXISTS (
    SELECT 1 FROM public.accounts
    WHERE id = v_invitation.account_id
      AND subscription_status IN ('active', 'trialing')
  ) THEN
    RAISE EXCEPTION 'invite_plan_inactive';
  END IF;

  SELECT account_id INTO v_old_account FROM public.users WHERE id = v_user_id;

  IF v_old_account IS NULL THEN
    RAISE EXCEPTION 'invite_invalid';
  END IF;

  -- Already a member of the inviting account; just settle the invitation.
  IF v_old_account = v_invitation.account_id THEN
    UPDATE public.invitations
      SET status = 'accepted', accepted_at = now()
      WHERE id = v_invitation.id;
    RETURN jsonb_build_object('account_id', v_invitation.account_id, 'role', v_invitation.role);
  END IF;

  SELECT count(*) INTO v_member_count
  FROM public.users WHERE account_id = v_old_account;

  -- Locations are not a signal: the signup trigger always creates one. Guests
  -- are. orders is scoped through locations, not account_id.
  SELECT (SELECT count(*) FROM public.customers WHERE account_id = v_old_account)
       + (SELECT count(*) FROM public.orders o
            JOIN public.locations l ON l.id = o.location_id
           WHERE l.account_id = v_old_account)
    INTO v_data_count;

  -- Their existing account holds real guests, or other people. Re-pointing them
  -- would orphan all of it, so refuse and let the UI explain.
  IF v_member_count > 1 OR v_data_count > 0 THEN
    RAISE EXCEPTION 'invite_account_has_data';
  END IF;

  UPDATE public.users
    SET account_id = v_invitation.account_id,
        role       = v_invitation.role
    WHERE id = v_user_id;

  -- Safe by the guard above: nothing but the signup trigger's default location
  -- and template, which cascade.
  DELETE FROM public.accounts WHERE id = v_old_account;

  UPDATE public.invitations
    SET status = 'accepted', accepted_at = now()
    WHERE id = v_invitation.id;

  RETURN jsonb_build_object('account_id', v_invitation.account_id, 'role', v_invitation.role);
END;
$$;

REVOKE ALL ON FUNCTION public.accept_invitation(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.accept_invitation(text) TO authenticated;
