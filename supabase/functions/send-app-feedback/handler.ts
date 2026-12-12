// Saves one note about the app (from the "Feedback on the app" button) and
// emails it to the ReviewSail inbox. Supabase and Resend are injected
// (index.ts wires the real ones) so these rules stay testable.

/** Keep in step with FEEDBACK_KINDS in src/lib/appFeedback.ts and the check in the app_feedback table. */
export const KIND_LABELS = {
  broken: 'Broken',
  confusing: 'Confusing',
  idea: 'Idea',
  love: 'Love it',
} as const

export type FeedbackKind = keyof typeof KIND_LABELS

export const MAX_TEXT = 4000

export type FeedbackRow = {
  account_id: string
  user_id: string
  user_email: string | null
  location_id: string | null
  property_name: string | null
  kind: FeedbackKind
  message: string
  expected: string | null
  page: string | null
  device: string | null
  app_version: string | null
}

export type AppFeedbackDeps = {
  /** The signed-in caller, from their own token. */
  getUser(authorization: string): Promise<{ id: string; email: string | null } | null>
  /** The caller's account, read with their own token. */
  callerAccountId(authorization: string, userId: string): Promise<string | null>
  /** The property's name, only when it belongs to this account. */
  propertyName(accountId: string, locationId: string): Promise<string | null>
  insert(row: FeedbackRow): Promise<{ id: string; created_at: string } | null>
  markEmailed(id: string): Promise<void>
  /** Sends one email. false when the provider refused it. */
  sendEmail(message: { to: string; replyTo?: string; subject: string; html: string }): Promise<boolean>
}

export type AppFeedbackConfig = {
  /** Where every note is emailed. */
  to: string
  appUrl?: string
  /** false when RESEND_API_KEY is missing: the note is still saved. */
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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

/** Filled in by the app, not typed by the person, so trim rather than refuse. */
const clipped = (value: unknown, max: number) => text(value).slice(0, max) || null

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

/** The note's first line, short enough for an inbox subject. */
export const subjectFor = (kind: FeedbackKind, message: string) => {
  const firstLine = message.split('\n')[0].trim()
  const short = firstLine.length > 60 ? `${firstLine.slice(0, 57).trimEnd()}…` : firstLine
  return `App feedback · ${KIND_LABELS[kind]}: ${short}`
}

export function feedbackEmailHtml(row: FeedbackRow, sentAt: string, appUrl: string | null) {
  const page = row.page && appUrl && row.page.startsWith('/')
    ? `<a href="${escapeHtml(appUrl + row.page)}" style="color: #0b63ce;">${escapeHtml(row.page)}</a>`
    : escapeHtml(row.page || '—')
  const detail = (label: string, value: string) =>
    `<tr><td style="padding: 4px 12px 4px 0; color: #64748b; white-space: nowrap; vertical-align: top;">${label}</td><td style="padding: 4px 0; color: #1e293b;">${value}</td></tr>`
  const block = (label: string, body: string) => `
            <p style="margin: 0 0 6px; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: #64748b;">${label}</p>
            <p style="margin: 0 0 20px; font-size: 15px; line-height: 1.6; color: #1e293b; white-space: pre-wrap;">${escapeHtml(body)}</p>`
  const allNotes = appUrl
    ? `<p style="margin: 24px 0 0;"><a href="${escapeHtml(appUrl)}/app-feedback" style="display: inline-block; background-color: #0b63ce; color: #ffffff; font-weight: 600; font-size: 14px; text-decoration: none; padding: 10px 18px; border-radius: 8px;">See all feedback</a></p>`
    : ''

  return `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; padding: 32px 16px; color: #1e293b;">
        <div style="max-width: 560px; margin: 0 auto; background-color: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0; overflow: hidden;">
          <div style="padding: 20px 28px; border-bottom: 1px solid #e2e8f0;">
            <p style="margin: 0; font-size: 13px; color: #64748b;">App feedback</p>
            <h2 style="margin: 4px 0 0; font-size: 20px; font-weight: 700;">${escapeHtml(KIND_LABELS[row.kind])}</h2>
          </div>
          <div style="padding: 24px 28px;">
            ${block('What happened', row.message)}
            ${row.expected ? block('What they expected', row.expected) : ''}
            <table style="font-size: 13px; border-collapse: collapse;">
              ${detail('From', escapeHtml(row.user_email || 'Unknown'))}
              ${detail('Property', escapeHtml(row.property_name || '—'))}
              ${detail('Page', page)}
              ${detail('Device', escapeHtml(row.device || '—'))}
              ${detail('Version', escapeHtml(row.app_version || '—'))}
              ${detail('Sent', escapeHtml(sentAt))}
            </table>
            ${allNotes}
          </div>
        </div>
      </div>
    `
}

export function createAppFeedbackHandler(config: AppFeedbackConfig, deps: AppFeedbackDeps) {
  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders })
    }

    try {
      const authHeader = req.headers.get('Authorization')
      if (!authHeader) return json({ error: 'Unauthorized' }, 401)

      const user = await deps.getUser(authHeader)
      if (!user) return json({ error: 'Unauthorized' }, 401)

      // The caller's own row decides the account, never the request body.
      const accountId = await deps.callerAccountId(authHeader, user.id)
      if (!accountId) return json({ error: 'Account not found' }, 404)

      const body = await req.json().catch(() => ({}))
      const kind = body.kind as FeedbackKind
      if (typeof kind !== 'string' || !Object.prototype.hasOwnProperty.call(KIND_LABELS, kind)) {
        return json({ error: 'Pick what kind of feedback this is.' }, 400)
      }
      const message = text(body.message)
      if (!message) return json({ error: 'Write a few words about what happened.' }, 400)
      const expected = text(body.expected)
      if (message.length > MAX_TEXT || expected.length > MAX_TEXT) {
        return json({ error: 'That is a bit long. Keep it under 4,000 characters.' }, 400)
      }

      const locationId = typeof body.locationId === 'string' && UUID_RE.test(body.locationId) ? body.locationId : null
      const propertyName = locationId ? await deps.propertyName(accountId, locationId) : null

      const row: FeedbackRow = {
        account_id: accountId,
        user_id: user.id,
        user_email: user.email,
        // A property from another account is dropped, not trusted.
        location_id: propertyName === null ? null : locationId,
        property_name: propertyName,
        kind,
        message,
        expected: expected || null,
        page: clipped(body.page, 500),
        device: clipped(body.device, 300),
        app_version: clipped(body.version, 100),
      }

      const saved = await deps.insert(row)
      if (!saved) return json({ error: "Couldn't save your feedback. Try again." }, 500)

      // The note is safe in the table from here on, so a failed email is
      // logged rather than shown: it can still be read on the App feedback page.
      let emailed = false
      if (config.emailConfigured) {
        const appUrl = (config.appUrl || req.headers.get('origin') || '').replace(/\/+$/, '') || null
        emailed = await deps.sendEmail({
          to: config.to,
          replyTo: user.email ?? undefined,
          subject: subjectFor(kind, message),
          html: feedbackEmailHtml(row, new Date(saved.created_at).toUTCString(), appUrl),
        })
        if (emailed) await deps.markEmailed(saved.id)
        else console.error('[send-app-feedback] Email was not sent for', saved.id)
      } else {
        console.warn('[send-app-feedback] RESEND_API_KEY is not set; saved without emailing.', saved.id)
      }

      return json({ success: true, id: saved.id, emailed })
    } catch (error) {
      console.error('[send-app-feedback] Unexpected error:', error)
      return json({ error: "Couldn't send your feedback. Try again." }, 500)
    }
  }
}
