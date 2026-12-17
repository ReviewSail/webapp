import { serve } from "https://deno.land/std@0.190.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'
import { createInviteHandler, generateToken } from './handler.ts'

const supabaseUrl = Deno.env.get('SUPABASE_URL')!
const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!
const resendApiKey = Deno.env.get('RESEND_API_KEY')
const resendFromEmail = Deno.env.get('RESEND_FROM_EMAIL') || 'reviews@reviewsail.com'

// The caller's own token, so row-level security decides which row they see.
const asUser = (authorization: string) => createClient(supabaseUrl, anonKey, {
  global: { headers: { Authorization: authorization } },
})
const service = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

serve(createInviteHandler(
  { supabaseUrl, appUrl: Deno.env.get('APP_URL'), emailConfigured: !!resendApiKey },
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
    async account(accountId) {
      const { data, error } = await service
        .from('accounts')
        .select('name, subscription_status')
        .eq('id', accountId)
        .single()
      return error || !data ? null : { name: data.name, subscriptionStatus: data.subscription_status }
    },
    async isMember(accountId, email) {
      const { data } = await service
        .from('users')
        .select('id')
        .eq('account_id', accountId)
        .ilike('email', email)
        .maybeSingle()
      return !!data
    },
    async takeAllowance(accountId) {
      // EGRESS-COST: low — one counter, answered with two values.
      const { data, error } = await service.rpc('take_daily_allowance', { p_account_id: accountId, p_kind: 'invite' })
      if (error) throw new Error('Could not check the daily limit')
      return data
    },
    async revokePending(accountId, email) {
      await service
        .from('invitations')
        .update({ status: 'revoked' })
        .eq('account_id', accountId)
        .eq('status', 'pending')
        .ilike('email', email)
    },
    async insertInvitation(row) {
      const { data, error } = await service
        .from('invitations')
        .insert(row)
        .select('id, email, role, expires_at, created_at, status')
        .single()
      if (error || !data) {
        console.error('[invite-team-member] Failed to create invitation:', error)
        return null
      }
      return data
    },
    async revokeInvitation(id) {
      await service.from('invitations').update({ status: 'revoked' }).eq('id', id)
    },
    async sendEmail({ to, subject, html }) {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ from: resendFromEmail, to, subject, html }),
      })
      if (!response.ok) {
        console.error('[invite-team-member] Resend API error:', await response.text())
      }
      return response.ok
    },
    token: generateToken,
  },
))
