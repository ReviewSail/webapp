// Stripe's billing portal for the caller's account, and whether the account
// has a card saved. Supabase and Stripe are injected (index.ts wires the real
// ones) so these rules stay testable.
//
// Cancelling, resuming, swapping the payment method and downloading invoices
// all happen in Stripe's hosted portal, so none of that lives in this app.
// The portal is configured once at
// https://dashboard.stripe.com/settings/billing/portal

export type PortalAccount = {
  stripeCustomerId: string | null
  stripeSubscriptionId: string | null
}

export type PortalDeps = {
  getUserId(authorization: string): Promise<string | null>
  /** The caller's own users row, read with their own token. */
  callerRow(authorization: string, userId: string): Promise<{ accountId: string; role: string } | null>
  /** The caller's account, read with their own token. */
  account(authorization: string, accountId: string): Promise<PortalAccount | null>
  /** One Stripe API call: GET without params, POST with them. null when Stripe refused it. */
  stripe(path: string, params?: URLSearchParams): Promise<any | null>
}

export type PortalConfig = {
  appUrl?: string
  /** false when STRIPE_SECRET_KEY is missing: the portal is mocked. */
  stripeConfigured: boolean
}

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

const PORTAL_FAILED = "Couldn't open the billing portal. Try again in a moment."
const idOf = (value: any): string | null => typeof value === 'string' ? value : value?.id ?? null

/** An empty or unreadable body is the plain portal request, as before. */
const readRequest = async (req: Request): Promise<{ check?: unknown; flow?: unknown }> => {
  try {
    const body = await req.json()
    return body && typeof body === 'object' ? body : {}
  } catch {
    return {}
  }
}

/**
 * Whether Stripe will find a card when a free trial ends. Stripe looks at the
 * subscription's and the customer's default payment method; the portal's
 * card form saves a new card as the customer's default. A card that is only
 * attached doesn't count, so it doesn't count here either.
 */
async function hasCard(deps: PortalDeps, account: PortalAccount): Promise<boolean | 'failed'> {
  const customerId = account.stripeCustomerId
  if (!customerId) return false
  const customer = await deps.stripe(`customers/${encodeURIComponent(customerId)}`)
  if (!customer || customer.id !== customerId) return 'failed'
  if (customer.deleted) return false
  if (customer.invoice_settings?.default_payment_method || customer.default_source) return true
  if (!account.stripeSubscriptionId) return false
  const subscription = await deps.stripe(`subscriptions/${encodeURIComponent(account.stripeSubscriptionId)}`)
  if (!subscription || subscription.id !== account.stripeSubscriptionId) return 'failed'
  if (idOf(subscription.customer) !== customerId) return false
  return !!(subscription.default_payment_method || subscription.default_source)
}

export function createPortalHandler(config: PortalConfig, deps: PortalDeps) {
  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })

    try {
      const authorization = req.headers.get('Authorization')
      if (!authorization) return json({ error: 'Unauthorized' }, 401)
      const userId = await deps.getUserId(authorization)
      if (!userId) return json({ error: 'Unauthorized' }, 401)

      const caller = await deps.callerRow(authorization, userId)
      if (!caller) return json({ error: 'Account not found' }, 404)
      // Billing is admin-only. RLS already hides accounts rows from staff, but the
      // check belongs here too so the failure is a clear 403 rather than a 404.
      if (caller.role !== 'admin') return json({ error: 'Only admins can manage billing.' }, 403)

      const account = await deps.account(authorization, caller.accountId)
      if (!account) return json({ error: 'Account not found' }, 404)

      const request = await readRequest(req)

      // Read-only: the Billing tab asks this during a free trial. null means
      // "can't tell", which the app treats like no card.
      if (request.check === 'card') {
        if (!config.stripeConfigured) return json({ hasCard: null })
        const found = await hasCard(deps, account)
        if (found === 'failed') return json({ error: "Couldn't check for a saved card." }, 502)
        return json({ hasCard: found })
      }

      const origin = req.headers.get('origin') || config.appUrl || 'http://localhost:5173'
      const returnUrl = `${origin.replace(/\/+$/, '')}/settings?tab=billing`

      if (!config.stripeConfigured) {
        console.log('[create-portal-session] STRIPE_SECRET_KEY missing; returning mock portal URL.')
        return json({ url: `${returnUrl}&portal_mock=true`, isMock: true })
      }

      // No Stripe customer means they have never checked out. The client turns
      // this into an "Upgrade" prompt rather than an error.
      if (!account.stripeCustomerId) return json({ error: 'no_customer' }, 400)

      const params = new URLSearchParams({ customer: account.stripeCustomerId, return_url: returnUrl })
      let session = null
      if (request.flow === 'add_card') {
        // Straight to the card form, then back to Billing.
        const addCard = new URLSearchParams(params)
        addCard.set('flow_data[type]', 'payment_method_update')
        addCard.set('flow_data[after_completion][type]', 'redirect')
        addCard.set('flow_data[after_completion][redirect][return_url]', returnUrl)
        session = await deps.stripe('billing_portal/sessions', addCard)
      }
      // The plain portal also has the card form, one click further in. It is
      // the fallback if the portal's settings turn the direct link down.
      if (!session?.url) session = await deps.stripe('billing_portal/sessions', params)
      if (typeof session?.url !== 'string') return json({ error: PORTAL_FAILED }, 502)
      return json({ url: session.url })
    } catch (error) {
      console.error('[create-portal-session] Unexpected error:', error instanceof Error ? error.message : error)
      return json({ error: PORTAL_FAILED }, 500)
    }
  }
}
