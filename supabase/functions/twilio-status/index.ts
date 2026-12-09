import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'
import { createStatusHandler } from './handler.ts'

// Deployed with verify_jwt=false: Twilio cannot sign in, so every request is
// checked against Twilio's signature instead.
const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const supabase = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

// Final states are never overwritten by a late "sent" report.
const FINAL = ['delivered', 'undelivered', 'failed'];

const handle = createStatusHandler({
  authToken: Deno.env.get('TWILIO_AUTH_TOKEN'),
  // The address process-reviews gave Twilio; the signature covers it exactly.
  url: `${supabaseUrl.replace(/\/+$/, '')}/functions/v1/twilio-status`,
}, {
  record: async (sid, status, errorCode) => {
    let update = supabase.from('message_send_attempts')
      .update({ delivery_status: status, delivery_error: errorCode, delivery_updated_at: new Date().toISOString() })
      .eq('provider_id', sid).eq('channel', 'sms');
    if (!FINAL.includes(status)) {
      update = update.or(`delivery_status.is.null,delivery_status.not.in.(${FINAL.join(',')})`);
    }
    const { error } = await update;
    if (error) throw error;
  },
  optOut: async (phone) => {
    await supabase.from('opt_outs').insert({ phone });
  },
});

Deno.serve(async (req) => {
  try {
    return await handle(req);
  } catch (error) {
    console.error('[twilio-status] Could not record a delivery report:', error);
    // A 500 makes Twilio try again later.
    return new Response(null, { status: 500 });
  }
});
