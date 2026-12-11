import { serve } from "https://deno.land/std@0.190.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'
import { createPortalHandler } from './handler.ts'

const supabaseUrl = Deno.env.get('SUPABASE_URL')!
const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!
const stripeSecretKey = Deno.env.get('STRIPE_SECRET_KEY')

// The caller's own token, so row-level security decides which rows they see.
const asUser = (authorization: string) => createClient(supabaseUrl, anonKey, {
  global: { headers: { Authorization: authorization } },
})

serve(createPortalHandler(
  { appUrl: Deno.env.get('APP_URL'), stripeConfigured: !!stripeSecretKey },
  {
    async getUserId(authorization) {
      const { data: { user }, error } = await asUser(authorization).auth.getUser()
      return error || !user ? null : user.id
    },
    async callerRow(authorization, userId) {
      const { data, error } = await asUser(authorization)
        .from('users')
        .select('account_id, role')
        .eq('id', userId)
        .single()
      return error || !data ? null : { accountId: data.account_id, role: data.role }
    },
    async account(authorization, accountId) {
      const { data, error } = await asUser(authorization)
        .from('accounts')
        .select('stripe_customer_id, stripe_subscription_id')
        .eq('id', accountId)
        .single()
      return error || !data
        ? null
        : { stripeCustomerId: data.stripe_customer_id, stripeSubscriptionId: data.stripe_subscription_id }
    },
    async stripe(path, params) {
      const response = await fetch('https://api.stripe.com/v1/' + path, {
        method: params ? 'POST' : 'GET',
        headers: {
          'Authorization': `Bearer ${stripeSecretKey}`,
          ...(params ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        },
        ...(params ? { body: params.toString() } : {}),
        signal: AbortSignal.timeout(10000),
      })
      if (!response.ok) {
        // Stripe's message can name internal configuration; log it, don't ship it.
        console.error('[create-portal-session] Stripe error:', await response.text())
        return null
      }
      return response.json()
    },
  },
))
