import { serve } from "https://deno.land/std@0.190.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'
import { billingAtStripe, createDeleteAccountHandler, type DeletionRow } from './handler.ts'

const supabaseUrl = Deno.env.get('SUPABASE_URL')!
const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!
const stripeSecretKey = Deno.env.get('STRIPE_SECRET_KEY')
const resendApiKey = Deno.env.get('RESEND_API_KEY')
const resendFromEmail = Deno.env.get('RESEND_FROM_EMAIL') || 'reviews@reviewsail.com'

const quiet = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
// The caller's own token, so row-level security decides which row they see.
const asUser = (authorization: string) => createClient(supabaseUrl, anonKey, {
  global: { headers: { Authorization: authorization } }, auth: quiet,
})
const service = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: quiet })

const fail = (what: string): never => { throw new Error(what) }

// Read-only: GET requests only. Stripe changes are on hold.
const stripeGet = async (path: string) => {
  const response = await fetch('https://api.stripe.com/v1/' + path, {
    headers: { Authorization: `Bearer ${stripeSecretKey}` },
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) {
    console.error('[delete-account] Stripe lookup refused:', response.status)
    return null
  }
  return response.json()
}

// Removes every file in one folder of a bucket, a page at a time.
const emptyFolder = async (bucket: string, folder: string) => {
  for (let page = 0; page < 50; page++) {
    const { data, error } = await service.storage.from(bucket).list(folder, { limit: 100 })
    if (error) fail('storage list failed')
    const paths = (data ?? []).filter(item => item.name).map(item => `${folder}/${item.name}`)
    if (!paths.length) return
    const removed = await service.storage.from(bucket).remove(paths)
    if (removed.error) fail('storage remove failed')
  }
  fail('storage folder too large')
}

serve(createDeleteAccountHandler(
  {
    cronSecret: Deno.env.get('CRON_SECRET'),
    appUrl: Deno.env.get('APP_URL')?.replace(/\/+$/, ''),
    emailConfigured: !!resendApiKey,
    supportEmail: 'hello@reviewsail.com',
  },
  {
    async getUser(authorization) {
      const { data: { user }, error } = await asUser(authorization).auth.getUser()
      return error || !user ? null : { id: user.id, email: user.email ?? null }
    },
    async callerRow(authorization, userId) {
      const { data, error } = await asUser(authorization)
        .from('users')
        .select('account_id, role')
        .eq('id', userId)
        .maybeSingle()
      return error || !data ? null : { accountId: data.account_id, role: data.role }
    },
    async account(accountId) {
      const { data, error } = await service
        .from('accounts')
        .select('name, subscription_status, stripe_customer_id, stripe_subscription_id')
        .eq('id', accountId)
        .maybeSingle()
      if (error) fail('account read failed')
      return data
        ? {
          name: data.name,
          subscriptionStatus: data.subscription_status,
          stripeCustomerId: data.stripe_customer_id,
          stripeSubscriptionId: data.stripe_subscription_id,
        }
        : null
    },
    async checkPassword(email, password, userId) {
      // A throwaway client: the check must not touch any session but its own.
      const check = createClient(supabaseUrl, anonKey, { auth: quiet })
      try {
        const { data, error } = await check.auth.signInWithPassword({ email, password })
        if (error) {
          const code = (error as { code?: string }).code
          return code === 'invalid_credentials' || /invalid login credentials/i.test(error.message) ? 'wrong' : 'failed'
        }
        // Ends the session this check just opened.
        await check.auth.signOut({ scope: 'local' }).catch(() => {})
        return data.user?.id === userId ? 'ok' : 'failed'
      } catch {
        return 'failed'
      }
    },
    billing: account => billingAtStripe(account, !!stripeSecretKey, stripeGet),
    async schedule(accountId, actorId) {
      const { data, error } = await service.rpc('schedule_account_deletion', { p_account_id: accountId, p_actor_id: actorId })
      if (error || !data) fail(error?.message ?? 'not scheduled')
      return { scheduledFor: data.scheduled_for, already: data.already === true }
    },
    async adminEmails(accountId) {
      const { data, error } = await service.from('users').select('email').eq('account_id', accountId).eq('role', 'admin')
      if (error) fail('admin read failed')
      return (data ?? []).map(row => row.email).filter((email): email is string => !!email)
    },
    async sendEmail({ to, subject, html }) {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${resendApiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: resendFromEmail, to, subject, html }),
        signal: AbortSignal.timeout(10000),
      })
      if (!response.ok) console.error('[delete-account] Resend refused an email:', response.status)
      return response.ok
    },
    async claim(limit) {
      const { data, error } = await service.rpc('claim_account_deletions', { p_limit: limit })
      if (error) fail('claim failed')
      return (data ?? []) as DeletionRow[]
    },
    async startPurge(id, billing) {
      const { data, error } = await service.rpc('start_account_purge', { p_id: id, p_billing: billing })
      if (error || !data) fail('start failed')
      return data as DeletionRow
    },
    async deletePhotos(accountId) {
      const { data, error } = await service.from('locations').select('id').eq('account_id', accountId)
      if (error) fail('locations read failed')
      for (const location of data ?? []) await emptyFolder('property-photos', location.id)
      await emptyFolder('app-feedback-photos', accountId)
    },
    async purgeData(id) {
      const { error } = await service.rpc('purge_account_data', { p_id: id })
      if (error) fail('purge failed')
    },
    async deleteSignIn(userId) {
      const { error } = await service.auth.admin.deleteUser(userId)
      if (!error) return 'deleted'
      if (error.status === 404 || (error as { code?: string }).code === 'user_not_found') return 'missing'
      return fail('sign-in delete failed')
    },
    async update(id, patch) {
      const { error } = await service.from('account_deletions').update(patch).eq('id', id)
      if (error) fail('deletion update failed')
    },
    now: () => new Date(),
  },
))
