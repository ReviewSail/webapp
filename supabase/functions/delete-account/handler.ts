// Account deletion, in two halves (migration 20261212132849 explains the plan):
//
//   An administrator, signed in, schedules it: they type the business name (or
//   DELETE), give their password, and billing must be over, confirmed read-only
//   at Stripe. Nothing is deleted for 14 days; the admins get an email.
//
//   The hourly cron run (Authorization: the cron secret) purges what is due, a
//   step at a time. Each finished step is recorded, so a run that fails halfway
//   is resumed by the next one, never left half done.
//
// Supabase, Stripe, Auth, storage and email are injected (index.ts wires the
// real ones) so every path here is testable.

export type Billing = 'clear' | 'live' | 'unknown'

export type AccountRow = {
  name: string | null
  subscriptionStatus: string | null
  stripeCustomerId: string | null
  stripeSubscriptionId: string | null
}

/** A row of public.account_deletions, as far as this function needs it. */
export type DeletionRow = {
  id: string
  account_id: string
  state: string
  scheduled_for: string
  attempts: number
  member_ids: string[] | null
  notify_emails: string[] | null
  account_name: string | null
  storage_deleted_at: string | null
  data_deleted_at: string | null
  sign_ins_deleted_at: string | null
}

export type DeleteAccountDeps = {
  getUser(authorization: string): Promise<{ id: string; email: string | null } | null>
  /** The caller's own users row, read with their own token. */
  callerRow(authorization: string, userId: string): Promise<{ accountId: string; role: string } | null>
  /** null only when the account doesn't exist; a failed read throws. */
  account(accountId: string): Promise<AccountRow | null>
  checkPassword(email: string, password: string, userId: string): Promise<'ok' | 'wrong' | 'failed'>
  billing(account: AccountRow): Promise<Billing>
  /** schedule_account_deletion(); throws with the database's message. */
  schedule(accountId: string, actorId: string): Promise<{ scheduledFor: string; already: boolean }>
  adminEmails(accountId: string): Promise<string[]>
  /** Sends one email. false when the provider refused it. */
  sendEmail(message: { to: string; subject: string; html: string }): Promise<boolean>
  claim(limit: number): Promise<DeletionRow[]>
  startPurge(id: string, billing: Billing): Promise<DeletionRow>
  deletePhotos(accountId: string): Promise<void>
  purgeData(id: string): Promise<void>
  /** 'missing' when an earlier run already deleted it. Throws on failure. */
  deleteSignIn(userId: string): Promise<'deleted' | 'missing'>
  update(id: string, patch: Record<string, unknown>): Promise<void>
  now(): Date
}

export type DeleteAccountConfig = {
  cronSecret?: string
  appUrl?: string
  /** false when RESEND_API_KEY is missing: nothing is emailed. */
  emailConfigured: boolean
  supportEmail: string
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

/** Plan states that still bill, or could. Stripe's names; the app stores the same. */
export const LIVE_PLAN = ['active', 'trialing', 'past_due', 'unpaid', 'incomplete', 'paused']

const normalize = (value: string) => value.normalize('NFC').trim().replace(/\s+/g, ' ')

/** What the admin types: the business name they chose, or DELETE (signup's "My Account" wasn't chosen). */
export function confirmationWord(name: string | null): string {
  const chosen = name ? normalize(name) : ''
  return chosen && chosen !== 'My Account' ? chosen : 'DELETE'
}

export const confirmationMatches = (typed: string, expected: string) => normalize(typed) === normalize(expected)

/**
 * Whether billing is over, read-only. stripeGet returns the parsed body, or
 * null for any refusal; it never changes anything at Stripe.
 */
export async function billingAtStripe(
  account: AccountRow,
  stripeConfigured: boolean,
  stripeGet: (path: string) => Promise<any | null>,
): Promise<Billing> {
  // The free trial that setup starts has no subscription, so it bills nothing.
  const freeTrial = account.subscriptionStatus === 'trialing' && !account.stripeSubscriptionId
  if (!freeTrial && LIVE_PLAN.includes(account.subscriptionStatus ?? '')) return 'live'
  if (!account.stripeCustomerId && !account.stripeSubscriptionId) return 'clear'
  if (!stripeConfigured) return 'unknown'
  try {
    if (account.stripeSubscriptionId) {
      const subscription = await stripeGet(`subscriptions/${encodeURIComponent(account.stripeSubscriptionId)}`)
      if (!subscription || typeof subscription.status !== 'string') return 'unknown'
      if (LIVE_PLAN.includes(subscription.status)) return 'live'
    }
    if (account.stripeCustomerId) {
      const list = await stripeGet(`subscriptions?customer=${encodeURIComponent(account.stripeCustomerId)}&status=all&limit=100`)
      if (!list || !Array.isArray(list.data) || list.has_more) return 'unknown'
      if (list.data.some((subscription: any) => LIVE_PLAN.includes(subscription?.status))) return 'live'
    }
    return 'clear'
  } catch {
    return 'unknown'
  }
}

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

export const deletionDate = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso))

const shell = (heading: string, body: string) => `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; padding: 40px 20px; color: #1e293b;">
        <div style="max-width: 500px; margin: 0 auto; background-color: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0; padding: 32px;">
          <h2 style="margin: 0 0 16px; font-size: 20px; font-weight: 800;">${heading}</h2>
          ${body}
        </div>
      </div>
    `

const p = (text: string) => `<p style="font-size: 15px; line-height: 1.6; color: #475569; margin: 0 0 16px;">${text}</p>`

export function scheduledEmail(input: { name: string | null; scheduledFor: string; appUrl?: string; supportEmail: string }) {
  const date = deletionDate(input.scheduledFor)
  const word = confirmationWord(input.name)
  const what = word === 'DELETE' ? 'your team’s ReviewSail account' : `<strong>${escapeHtml(word)}</strong> on ReviewSail`
  const link = input.appUrl
    ? `<p style="margin: 24px 0;"><a href="${escapeHtml(input.appUrl)}/settings?tab=account" style="display: inline-block; background-color: #0071c2; color: #ffffff; font-weight: bold; font-size: 14px; text-decoration: none; padding: 12px 24px; border-radius: 8px;">Open ReviewSail</a></p>`
    : ''
  return {
    subject: `Your ReviewSail account will be deleted on ${date}`,
    html: shell(`Your account will be deleted on ${date}`, [
      p(`An administrator asked to delete ${what}. On ${date} we’ll delete its properties, stays and guests, messages and feedback, and everyone’s sign-in.`),
      p('Until then, no messages go to guests and staff can’t sign in.'),
      p('To keep the account, sign in and choose <strong>Keep my account</strong>. If you didn’t ask for this, keep the account and change your password.'),
      link,
      p(`Questions? Email ${escapeHtml(input.supportEmail)}.`),
    ].join('')),
  }
}

export function deletedEmail(input: { name: string | null; supportEmail: string }) {
  const word = confirmationWord(input.name)
  const what = word === 'DELETE' ? 'Your team’s ReviewSail account' : `<strong>${escapeHtml(word)}</strong>`
  return {
    subject: 'Your ReviewSail account has been deleted',
    html: shell('Your account has been deleted', [
      p(`${what} has been deleted from ReviewSail, with its properties, stays and guests, messages and feedback, and every sign-in.`),
      p(`Thank you for using ReviewSail. Questions? Email ${escapeHtml(input.supportEmail)}.`),
    ].join('')),
  }
}

/** One refusal, with a code the app can act on and words it can show. */
const refuse = (status: number, code: string, error: string) => json({ success: false, code, error }, status)

async function scheduleDeletion(req: Request, authorization: string, config: DeleteAccountConfig, deps: DeleteAccountDeps) {
  const user = await deps.getUser(authorization)
  if (!user) return refuse(401, 'signed_out', 'Please sign in again.')
  const caller = await deps.callerRow(authorization, user.id)
  if (!caller) return refuse(404, 'no_account', 'Account not found. Nothing was deleted.')
  if (caller.role !== 'admin') return refuse(403, 'not_admin', 'Only administrators can delete the account.')

  const body = await req.json().catch(() => ({}))
  const confirm = typeof body?.confirm === 'string' ? body.confirm : ''
  const password = typeof body?.password === 'string' ? body.password : ''

  const account = await deps.account(caller.accountId)
  if (!account) return refuse(404, 'no_account', 'Account not found. Nothing was deleted.')
  const expected = confirmationWord(account.name)
  if (!confirmationMatches(confirm, expected)) return refuse(400, 'confirm_mismatch', `Type ${expected} to confirm.`)
  if (!password || !user.email) return refuse(400, 'password_required', 'Enter your password.')

  const check = await deps.checkPassword(user.email, password, user.id)
  if (check === 'wrong') return refuse(403, 'wrong_password', 'That isn’t your password.')
  if (check === 'failed') return refuse(503, 'password_unchecked', 'We couldn’t check your password. Nothing was deleted. Try again.')

  const billing = await deps.billing(account)
  if (billing === 'live') return refuse(409, 'plan_active', 'Cancel your plan in Billing first.')
  if (billing === 'unknown') return refuse(503, 'billing_unchecked', 'We couldn’t check your billing. Nothing was deleted. Try again.')

  let scheduled: { scheduledFor: string; already: boolean }
  try {
    scheduled = await deps.schedule(caller.accountId, user.id)
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message.includes('plan_active')) return refuse(409, 'plan_active', 'Cancel your plan in Billing first.')
    if (message.includes('not_admin')) return refuse(403, 'not_admin', 'Only administrators can delete the account.')
    return refuse(503, 'not_scheduled', 'We couldn’t schedule the deletion. Nothing was deleted. Try again.')
  }

  // Once per deletion; a repeated request leaves the first emails standing.
  let emailed = false
  if (!scheduled.already && config.emailConfigured) {
    const message = scheduledEmail({ name: account.name, scheduledFor: scheduled.scheduledFor, appUrl: config.appUrl, supportEmail: config.supportEmail })
    const to = await deps.adminEmails(caller.accountId).catch(() => [] as string[])
    const sent = await Promise.all(to.map(address => deps.sendEmail({ to: address, ...message }).catch(() => false)))
    emailed = sent.length > 0 && sent.every(Boolean)
  }
  return json({ success: true, scheduled_for: scheduled.scheduledFor, emailed })
}

/** Works through due deletions. Each step is skipped when an earlier run finished it. */
export async function runPurge(config: DeleteAccountConfig, deps: DeleteAccountDeps) {
  let finished = 0, held = 0, failed = 0
  const due = await deps.claim(5)
  for (const claimed of due) {
    let row = claimed
    let step = 'start'
    try {
      if (row.state !== 'purging') {
        const account = await deps.account(row.account_id)
        // An account that is already gone has no billing left to check.
        const billing: Billing = account ? await deps.billing(account) : 'clear'
        row = await deps.startPurge(row.id, billing)
        if (row.state !== 'purging') { held++; continue }
      }
      step = 'photos'
      if (!row.storage_deleted_at) {
        await deps.deletePhotos(row.account_id)
        await deps.update(row.id, { storage_deleted_at: deps.now().toISOString() })
      }
      step = 'data'
      if (!row.data_deleted_at) await deps.purgeData(row.id)
      step = 'sign_ins'
      if (!row.sign_ins_deleted_at) {
        for (const userId of row.member_ids ?? []) await deps.deleteSignIn(userId)
        await deps.update(row.id, { sign_ins_deleted_at: deps.now().toISOString() })
      }
      step = 'finish'
      if (config.emailConfigured) {
        const message = deletedEmail({ name: row.account_name, supportEmail: config.supportEmail })
        await Promise.all((row.notify_emails ?? []).map(to => deps.sendEmail({ to, ...message }).catch(() => false)))
      }
      // What's left: the account's id, the dates and the attempt count.
      await deps.update(row.id, {
        state: 'done', completed_at: deps.now().toISOString(),
        member_ids: null, notify_emails: null, account_name: null, requested_by: null,
        last_error: null, lease_until: null,
      })
      finished++
    } catch {
      failed++
      // A step name only: an error message could carry personal data.
      await deps.update(row.id, { attempts: row.attempts + 1, last_error: `${step}_failed`, lease_until: null }).catch(() => {})
    }
  }
  return { success: failed === 0, claimed: due.length, finished, held, failed }
}

export function createDeleteAccountHandler(config: DeleteAccountConfig, deps: DeleteAccountDeps) {
  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })
    if (req.method !== 'POST') return refuse(405, 'method_not_allowed', 'POST required.')
    try {
      const authorization = req.headers.get('Authorization')
      if (config.cronSecret && authorization === `Bearer ${config.cronSecret}`) {
        const result = await runPurge(config, deps)
        return json(result, result.success ? 200 : 503)
      }
      if (!authorization) return refuse(401, 'signed_out', 'Please sign in.')
      return await scheduleDeletion(req, authorization, config, deps)
    } catch (error) {
      console.error('[delete-account] Unexpected error:', error instanceof Error ? error.name : 'unknown')
      return refuse(503, 'unavailable', 'Deletion is unavailable right now. Nothing was deleted.')
    }
  }
}
