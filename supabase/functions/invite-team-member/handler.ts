// Invites someone to the caller's team by email. Supabase, Resend and the
// token source are injected (index.ts wires the real ones) so these rules
// stay testable.

export type TeamRole = 'admin' | 'staff'

export type Invitation = {
  id: string
  email: string
  role: TeamRole
  expires_at: string
  created_at: string
  status: string
}

export type InviteDeps = {
  getUserId(authorization: string): Promise<string | null>
  /** The caller's own users row, read with their own token. */
  callerRow(authorization: string, userId: string): Promise<{ accountId: string; role: string } | null>
  account(accountId: string): Promise<{ name: string | null; subscriptionStatus: string | null } | null>
  isMember(accountId: string, email: string): Promise<boolean>
  /** Counts one invite against the account's daily limit; not allowed once it is used up, or once ReviewSail's own limit is (`everyone`). */
  takeAllowance(accountId: string): Promise<{ allowed: boolean; limit: number; everyone?: boolean }>
  /** Revokes any live invite to this address, so the new link is the only one that works. */
  revokePending(accountId: string, email: string): Promise<void>
  insertInvitation(row: {
    account_id: string
    email: string
    role: TeamRole
    token: string
    invited_by: string
  }): Promise<Invitation | null>
  revokeInvitation(id: string): Promise<void>
  /** Sends one email. false when the provider refused it. */
  sendEmail(message: { to: string; subject: string; html: string }): Promise<boolean>
  token(): string
}

export type InviteConfig = {
  supabaseUrl: string
  appUrl?: string
  /** false when RESEND_API_KEY is missing: the invite is created and its link logged. */
  emailConfigured: boolean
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

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Teammates come with the plan, free trial included (owner's decision,
 * 2026-12-11). accept_invitation() checks the same statuses when someone
 * joins, so an invite sent before a plan lapsed can't be used after it.
 */
export const TEAM_PLAN_STATUSES = ['active', 'trialing']

export const planRefusal = (status: string | null) =>
  status === 'past_due'
    ? "Your last payment didn't go through. Update it in Billing to invite teammates."
    : status === 'canceled'
      ? 'Your plan has ended. Restart it in Billing to invite teammates.'
      : 'Teammates come with your plan. Start your free trial in Billing to invite them.'

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

/** URL-safe, 256 bits. This token is the only thing standing between a link and account access. */
export const generateToken = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

export function inviteEmailHtml(input: { teamName: string | null; role: TeamRole; email: string; link: string }) {
  // Signup names every account "My Account"; until someone sets a real name,
  // the invite says "the team" rather than a name nobody chose.
  const named = input.teamName?.trim()
  const propertyName = escapeHtml(named && named !== 'My Account' ? named : 'the team')
  const roleLabel = input.role === 'admin' ? 'an admin' : 'a staff member'
  return `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; padding: 40px 20px; color: #1e293b;">
        <div style="max-width: 500px; margin: 0 auto; background-color: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
          <div style="background-color: #4f46e5; padding: 24px; text-align: center; color: #ffffff;">
            <h2 style="margin: 0; font-size: 20px; font-weight: 800;">Join ${propertyName} on ReviewSail</h2>
          </div>
          <div style="padding: 32px; text-align: center;">
            <p style="margin-top: 0; font-size: 15px; line-height: 1.6; color: #475569;">
              You've been invited to join <strong>${propertyName}</strong> on ReviewSail as ${roleLabel}.
            </p>
            <div style="margin: 24px 0;">
              <a href="${input.link}" style="display: inline-block; background-color: #4f46e5; color: #ffffff; font-weight: bold; font-size: 14px; text-decoration: none; padding: 12px 24px; border-radius: 8px;">
                Accept invite
              </a>
            </div>
            <p style="font-size: 12px; color: #64748b; margin: 0 0 16px;">
              Accept it with this email address (${escapeHtml(input.email)}). The link expires in 7 days.
            </p>
            <p style="font-size: 11px; color: #94a3b8; margin: 0;">
              If the button doesn't work, copy and paste this link into your browser:<br/>
              <span style="color: #4f46e5; word-break: break-all;">${input.link}</span>
            </p>
          </div>
        </div>
      </div>
    `
}

export function createInviteHandler(config: InviteConfig, deps: InviteDeps) {
  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders })
    }

    try {
      const authHeader = req.headers.get('Authorization')
      if (!authHeader) {
        return json({ error: 'Unauthorized' }, 401)
      }

      const userId = await deps.getUserId(authHeader)
      if (!userId) {
        return json({ error: 'Unauthorized' }, 401)
      }

      // The caller's own row is the only source of truth for which account this
      // invite belongs to. The request body used to supply accountId, which let
      // any signed-in user invite themselves into any account they could name.
      const caller = await deps.callerRow(authHeader, userId)
      if (!caller) {
        return json({ error: 'Account not found' }, 404)
      }

      if (caller.role !== 'admin') {
        return json({ error: 'Only admins can invite team members.' }, 403)
      }

      const accountId = caller.accountId
      const account = await deps.account(accountId)
      if (!account) {
        return json({ error: 'Account not found' }, 404)
      }

      if (!TEAM_PLAN_STATUSES.includes(account.subscriptionStatus ?? '')) {
        return json({ error: planRefusal(account.subscriptionStatus), code: 'plan_required' }, 402)
      }

      const body = await req.json().catch(() => ({}))
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
      const role: TeamRole = body.role === 'admin' ? 'admin' : 'staff'

      if (!EMAIL_RE.test(email)) {
        return json({ error: 'Enter a valid email address.' }, 400)
      }

      // Already on the team: inviting them again would do nothing useful.
      if (await deps.isMember(accountId, email)) {
        return json({ error: 'That person is already on your team.' }, 409)
      }

      // An invite is an email to someone who never asked for one, so each account
      // gets a limited number a day. Refused here, an earlier link keeps working.
      const allowance = await deps.takeAllowance(accountId)
      if (!allowance.allowed) {
        return json({ error: allowance.everyone
          ? 'ReviewSail can’t send more invites today. Try again tomorrow.'
          : `That’s ${allowance.limit} invites in 24 hours, the most we allow. Try again tomorrow.`, code: 'daily_limit' }, 429)
      }

      // Resending supersedes any live invite, so the recipient always has exactly
      // one working link and a fresh expiry.
      await deps.revokePending(accountId, email)

      const token = deps.token()
      const invitation = await deps.insertInvitation({ account_id: accountId, email, role, token, invited_by: userId })
      if (!invitation) {
        return json({ error: "Couldn't create the invite. Try again." }, 500)
      }

      // APP_URL wins over the request's Origin header. The link in this email is
      // a credential (it carries the invite token) and Origin is supplied by
      // whatever client called the function, so letting it choose the host meant
      // the token could be addressed somewhere other than the real app. Origin is
      // only a fallback for deployments that have not set APP_URL.
      const appUrl = config.appUrl?.replace(/\/+$/, '')
      if (!appUrl) {
        console.warn('[invite-team-member] APP_URL is not set; falling back to the request origin for the invite link.')
      }
      const origin = (appUrl || req.headers.get('origin') || config.supabaseUrl).replace(/\/+$/, '')
      const inviteLink = `${origin}/accept-invite?token=${encodeURIComponent(token)}`

      if (config.emailConfigured) {
        const sent = await deps.sendEmail({
          to: email,
          subject: `You've been invited to join ReviewSail`,
          html: inviteEmailHtml({ teamName: account.name, role, email, link: inviteLink }),
        })
        if (!sent) {
          // The invite row exists but nobody will ever see the link, so retract it
          // rather than leaving a pending invite that cannot be accepted.
          await deps.revokeInvitation(invitation.id)
          return json({ error: "Couldn't send the invite email. Check the sender domain and try again." }, 502)
        }
      } else {
        console.warn(`[invite-team-member] RESEND_API_KEY missing. Invite link: ${inviteLink}`)
      }

      return json({ success: true, invitation, emailed: config.emailConfigured })
    } catch (error) {
      console.error('[invite-team-member] Unexpected error:', error)
      return json({ error: "Couldn't create the invite. Try again." }, 500)
    }
  }
}
