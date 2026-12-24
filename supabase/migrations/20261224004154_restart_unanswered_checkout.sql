-- A checkout Stripe refused left an attempt without a session, and nothing could
-- replace it: after 20 hours the host could never pay. create-checkout-session
-- now asks Stripe first, and this lets it start such an attempt over.
--
-- prepare_billing_checkout as of 20261223205916, with one more condition. The
-- function that is live never asks for this, so apply it first.
begin;

create or replace function public.prepare_billing_checkout(
  p_account_id uuid,p_actor_id uuid,p_email text,p_app_url text,p_expired_operation uuid default null
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare a record; c record;
begin
  select id,name,stripe_customer_id,stripe_subscription_id,subscription_status,trial_ends_at into a
    from public.accounts where id=p_account_id for update;
  if not found or not exists (select 1 from public.users where id=p_actor_id
    and account_id=p_account_id and role='admin') then raise exception 'Checkout not authorized'; end if;
  if coalesce(a.subscription_status,'inactive') not in ('inactive','canceled','trialing')
    or (a.subscription_status='trialing' and a.stripe_subscription_id is not null) then
    return jsonb_build_object('blocked',true);
  end if;
  select operation_id,created_at,customer_id,session_id,request_snapshot into c
    from public.billing_checkout_attempts where account_id=p_account_id;
  -- Only the server may attest what Stripe said: that the exact stored session
  -- is over or, for an attempt that never got one, that Stripe opened none. The
  -- second only once the attempt is too old for Stripe to still be working on it.
  if found and c.operation_id=p_expired_operation
    and (c.session_id is not null or c.created_at < now() - interval '20 hours') then
    update public.billing_checkout_attempts set operation_id=gen_random_uuid(),created_at=now(),
      customer_id=a.stripe_customer_id,session_id=null,
      request_snapshot=jsonb_build_object('name',a.name,'email',p_email,'app_url',p_app_url)
      where account_id=p_account_id;
  elsif not found then
    insert into public.billing_checkout_attempts(account_id,customer_id,request_snapshot)
      values(p_account_id,a.stripe_customer_id,jsonb_build_object('name',a.name,'email',p_email,'app_url',p_app_url));
  end if;
  select operation_id,created_at,customer_id,session_id,request_snapshot into c
    from public.billing_checkout_attempts where account_id=p_account_id;
  return jsonb_build_object('operation_id',c.operation_id,'created_at',c.created_at,
    'customer_id',c.customer_id,'session_id',c.session_id,'snapshot',c.request_snapshot,
    'subscription_id',a.stripe_subscription_id,
    'trial_used',a.trial_ends_at is not null,
    'trial_days',coalesce(least(14,greatest(0,ceil(extract(epoch from a.trial_ends_at-c.created_at)/86400))),0)::integer);
end;
$$;

commit;
