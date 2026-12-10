import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'
import { createResendStatusHandler } from './handler.ts'

// Deployed with verify_jwt=false: Resend cannot sign in, so every request is
// checked against Resend's (Svix) signature instead. RESEND_WEBHOOK_SECRET is
// the webhook's signing secret from the Resend dashboard (whsec_...).
const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

const handle = createResendStatusHandler({
  secret: Deno.env.get('RESEND_WEBHOOK_SECRET'),
}, {
  find: async (emailId) => {
    const { data, error } = await supabase.from('message_send_attempts').select('request_id')
      .eq('provider_id', emailId).eq('channel', 'email').limit(1).maybeSingle();
    if (error) throw error;
    return data ? { requestId: data.request_id } : null;
  },
  record: async (emailId, report, kept) => {
    // The same write twilio-status makes for a text. "undelivered" and
    // "failed" make claim_message_send answer delivery_failed, so the text
    // may follow where the stay's rules allow.
    const { data, error } = await supabase.from('message_send_attempts')
      .update({ delivery_status: report.status, delivery_error: report.error, delivery_updated_at: new Date().toISOString() })
      .eq('provider_id', emailId).eq('channel', 'email')
      .or(`delivery_status.is.null,delivery_status.not.in.(${kept.join(',')})`)
      .select('order_id');
    if (error) throw error;
    return (data?.length ?? 0) > 0;
  },
  noteBounce: async (requestId) => {
    // The owner sees "Email bounced" on the guest (lib/guestStatus).
    const { error } = await supabase.from('message_events').insert({ request_id: requestId, event_type: 'bounced' });
    if (error) throw error;
  },
  optOut: async (requestId, address) => {
    // The address Resend complained about, even if the guest's record has
    // changed since; 23505 means it is already opted out.
    if (address) {
      const { error } = await supabase.from('opt_outs').insert({ email: address });
      if (error && error.code !== '23505') throw error;
    }
    // Then as if the guest had pressed Unsubscribe: their email and phone are
    // opted out and the owner sees "Unsubscribed".
    if (requestId) {
      const { error } = await supabase.rpc('submit_opt_out', { p_request_id: requestId });
      if (error) throw error;
    }
  },
});

Deno.serve(async (req) => {
  try {
    return await handle(req);
  } catch (error) {
    console.error('[resend-status] Could not record a delivery report:', error);
    // A 500 makes Resend try again later (5 s, 5 min, 30 min, then hours).
    return new Response(null, { status: 500 });
  }
});
