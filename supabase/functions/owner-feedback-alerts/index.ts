import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { createOwnerAlertHandler } from './handler.ts';
import { sendSendingHealthAlert } from './healthAlert.ts';
import { sendOperatorNotice } from './operatorNotices.ts';
import { sendTrialReminder } from './trialReminder.ts';

const config = {
  cronSecret: Deno.env.get('CRON_SECRET'), enabled: Deno.env.get('OWNER_ALERTS_ENABLED'),
  // Never fall back to guest/digest credentials: their schedules are independent.
  resendKey: Deno.env.get('OWNER_ALERT_RESEND_API_KEY'),
  from: Deno.env.get('OWNER_ALERT_RESEND_FROM_EMAIL'), appUrl: Deno.env.get('APP_URL'),
  supabaseUrl: Deno.env.get('SUPABASE_URL'),
};
// The request handler authenticates cron before this lazy service client is used.
const rpc = async (name: string, args: Record<string, unknown>) => {
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
  return await db.rpc(name, args);
};
const ownerAlerts = createOwnerAlertHandler(config, rpc);

serve(async (request: Request) => {
  const response = await ownerAlerts(request);
  // Same cron caller, checked again here: the health check, the notices to
  // ReviewSail and the trial reminders must never run for anyone else. They
  // never change the owner-alert response.
  if (request.method === 'POST' && !!config.cronSecret
    && request.headers.get('authorization') === `Bearer ${config.cronSecret}`) {
    try {
      const outcome = await sendSendingHealthAlert(config, rpc);
      if (outcome !== 'nothing_to_send') console.log(`[owner-feedback-alerts] Sending health alert: ${outcome}`);
    } catch {
      console.error('[owner-feedback-alerts] Sending health check failed.');
    }
    try {
      const outcome = await sendOperatorNotice(config, rpc);
      if (outcome !== 'nothing_to_send') console.log(`[owner-feedback-alerts] Operator notice: ${outcome}`);
    } catch {
      console.error('[owner-feedback-alerts] Operator notice failed.');
    }
    try {
      const outcome = await sendTrialReminder(config, rpc);
      if (outcome !== 'nothing_to_send') console.log(`[owner-feedback-alerts] Trial reminder: ${outcome}`);
    } catch {
      console.error('[owner-feedback-alerts] Trial reminder failed.');
    }
  }
  return response;
});
