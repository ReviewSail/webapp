import { serve } from "https://deno.land/std@0.190.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'
import { createAppFeedbackHandler, PHOTO_BUCKET } from './handler.ts'

const supabaseUrl = Deno.env.get('SUPABASE_URL')!
const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!
const resendApiKey = Deno.env.get('RESEND_API_KEY')
const resendFromEmail = Deno.env.get('RESEND_FROM_EMAIL') || 'reviews@reviewsail.com'

// The caller's own token, so row-level security decides which row they see.
const asUser = (authorization: string) => createClient(supabaseUrl, anonKey, {
  global: { headers: { Authorization: authorization } },
})
const service = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

serve(createAppFeedbackHandler(
  {
    // Set APP_FEEDBACK_TO to send notes somewhere other than the main inbox.
    to: Deno.env.get('APP_FEEDBACK_TO') || 'hello@reviewsail.com',
    appUrl: Deno.env.get('APP_URL'),
    emailConfigured: !!resendApiKey,
  },
  {
    async getUser(authorization) {
      const { data: { user }, error } = await asUser(authorization).auth.getUser()
      return error || !user ? null : { id: user.id, email: user.email ?? null }
    },
    async callerAccountId(authorization, userId) {
      const { data, error } = await asUser(authorization)
        .from('users')
        .select('account_id')
        .eq('id', userId)
        .single()
      return error || !data ? null : data.account_id
    },
    async takeAllowance(accountId) {
      // EGRESS-COST: low — one counter, answered with two values.
      const { data, error } = await service.rpc('take_daily_allowance', { p_account_id: accountId, p_kind: 'app_feedback' })
      if (error) throw new Error('Could not check the daily limit')
      return data
    },
    async propertyName(accountId, locationId) {
      const { data } = await service
        .from('locations')
        .select('name')
        .eq('id', locationId)
        .eq('account_id', accountId)
        .maybeSingle()
      return data ? (data.name ?? '') : null
    },
    async insert(row) {
      const { data, error } = await service
        .from('app_feedback')
        .insert(row)
        .select('id, created_at')
        .single()
      if (error || !data) {
        console.error('[send-app-feedback] Failed to save feedback:', error)
        return null
      }
      return data
    },
    async markEmailed(id) {
      await service.from('app_feedback').update({ emailed: true }).eq('id', id)
    },
    async uploadPhoto(path, photo) {
      const { error } = await service.storage
        .from(PHOTO_BUCKET)
        .upload(path, photo.bytes, { contentType: photo.contentType, upsert: false })
      if (error) console.error('[send-app-feedback] Storage error:', error)
      return !error
    },
    newId: () => crypto.randomUUID(),
    async sendEmail({ to, replyTo, subject, html, attachments }) {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: resendFromEmail, to, subject, html,
          ...(replyTo ? { reply_to: replyTo } : {}),
          ...(attachments ? { attachments } : {}),
        }),
      })
      if (!response.ok) {
        console.error('[send-app-feedback] Resend API error:', await response.text())
      }
      return response.ok
    },
  },
))
