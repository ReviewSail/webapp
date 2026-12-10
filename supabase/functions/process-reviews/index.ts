import { serve } from "https://deno.land/std@0.190.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'
import {
  composeCheckinEmail, composeInviteEmail, composeShareEmail, followUpKind, guestEmail,
  publicReviewUrl, storedPhotoUrl,
} from './inviteEmail.ts'
import {
  channelOrder, checkinText, composeText, estimateTextCost, fillCheckin, guestLanguage, ownCheckinWording,
  sendInOrder, senderNameFor, textCountry, textSegments, toE164,
} from './textRules.ts'
import { isOwnTestSend } from './testSend.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  // The hourly sweep notes how it ended, so a separate worker can tell the
  // operator when sending stops (see owner-feedback-alerts/healthAlert.ts).
  let recordSweep: ((ok: boolean) => Promise<void>) | null = null;

  try {
    let specificRequestId: string | null = null;

    if (req.method === 'POST') {
      try {
        const body = await req.json();
        if (body && body.review_request_id) {
          specificRequestId = body.review_request_id;
          console.log(`[process-reviews] Single request mode triggered for review_request_id: ${specificRequestId}`);
        }
      } catch (_) {
        // No body or invalid JSON
      }
    }

    const resendApiKey = Deno.env.get('RESEND_API_KEY');
    const resendFromEmail = Deno.env.get('RESEND_FROM_EMAIL') || 'reviews@reviewsail.com';
    const twilioAccountSid = Deno.env.get('TWILIO_ACCOUNT_SID');
    const twilioAuthToken = Deno.env.get('TWILIO_AUTH_TOKEN');
    // Texts go from each property's sender name, so no phone number is needed.
    const textsReady = !!twilioAccountSid && !!twilioAuthToken;

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    // --- AUTHENTICATION ---
    // Deployed with verify_jwt=false so pg_cron can reach it, so this function
    // must authenticate callers itself. Two legitimate callers:
    //   1. pg_cron, bearing CRON_SECRET  -> may run the full sweep.
    //   2. A signed-in user via triggerSingleResend -> single request they own.
    const cronSecret = Deno.env.get('CRON_SECRET');
    const authHeader = req.headers.get('Authorization');
    const isCronCaller = !!cronSecret && authHeader === `Bearer ${cronSecret}`;
    // The signed-in caller's own email, for "Email me a test" before a plan.
    let callerEmail: string | null = null;

    if (!isCronCaller) {
      if (!authHeader) {
        console.error("[process-reviews] Rejected unauthenticated invocation.");
        return new Response(JSON.stringify({ error: "Unauthorized." }), {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      // A user JWT only ever authorizes the single-request resend path.
      if (!specificRequestId) {
        console.error("[process-reviews] Rejected user-initiated full sweep.");
        return new Response(JSON.stringify({ error: "Unauthorized." }), {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const userClient = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, {
        global: { headers: { Authorization: authHeader } },
      });
      const { data: { user }, error: userError } = await userClient.auth.getUser();
      if (userError || !user) {
        console.error("[process-reviews] Rejected invalid user session.");
        return new Response(JSON.stringify({ error: "Unauthorized." }), {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      callerEmail = user.email ?? null;

      // The service-role client below bypasses RLS, so ownership must be
      // checked explicitly — otherwise any signed-in user could resend any
      // other tenant's review request.
      const { data: ownedRequest } = await userClient
        .from('review_requests')
        .select('id')
        .eq('id', specificRequestId)
        .maybeSingle();

      if (!ownedRequest) {
        console.error(`[process-reviews] User ${user.id} is not permitted to resend request ${specificRequestId}.`);
        return new Response(JSON.stringify({ error: "Not found." }), {
          status: 404,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }

    if (isCronCaller && !specificRequestId) {
      recordSweep = async (ok: boolean) => {
        const { error } = await supabase.rpc('record_sending_run', { p_ok: ok });
        if (error) console.error('[process-reviews] Could not record the run for the health check.');
      };
    }

    console.log("[process-reviews] Starting to process pending review requests & reminders");

    const currentUTCHour = new Date().getUTCHours();
    console.log(`[process-reviews] Current UTC Hour is: ${currentUTCHour}`);

    /**
     * The send hour is the property's LOCAL hour. Comparing it against UTC — as
     * this used to — meant a host in Los Angeles who chose 10:00 had guests
     * emailed at 03:00 their time.
     */
    const localHourFor = (timezone: string | null | undefined): number => {
      if (!timezone) return new Date().getUTCHours();
      try {
        return Number(
          new Intl.DateTimeFormat('en-US', {
            timeZone: timezone,
            hour: 'numeric',
            hour12: false,
          }).format(new Date()),
        ) % 24;
      } catch (_) {
        console.warn(`[process-reviews] Unknown timezone "${timezone}", falling back to UTC.`);
        return new Date().getUTCHours();
      }
    };

    /**
     * Today's calendar date at the property, as YYYY-MM-DD. 'en-CA' formats in
     * ISO order, so this needs no reassembly. Mid-stay scheduling compares
     * calendar days rather than instants, which is the only comparison that
     * survives a date-only checkin_date.
     */
    const localDateFor = (timezone: string | null | undefined): string => {
      const utcToday = new Date().toISOString().slice(0, 10);
      if (!timezone) return utcToday;
      try {
        return new Intl.DateTimeFormat('en-CA', {
          timeZone: timezone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(new Date());
      } catch (_) {
        console.warn(`[process-reviews] Unknown timezone "${timezone}", falling back to UTC.`);
        return utcToday;
      }
    };

    /**
     * checkin_date and checkout_date are timestamptz columns that only ever
     * hold midnight UTC of the date the host typed. They must be read back in
     * UTC: rendering them in a negative-offset zone would move every stay a day
     * earlier.
     */
    const utcDateOnly = (value: string | null | undefined): string | null => {
      if (!value) return null;
      const parsed = new Date(value);
      return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
    };

    /** Calendar arithmetic on a YYYY-MM-DD string, via UTC so DST cannot shift it. */
    const addDays = (dateStr: string, days: number): string => {
      const shifted = new Date(`${dateStr}T00:00:00Z`);
      shifted.setUTCDate(shifted.getUTCDate() + days);
      return shifted.toISOString().slice(0, 10);
    };

    // Guest-facing links must point at the web app, not the Supabase API host.
    const appUrl = (Deno.env.get('APP_URL') || supabaseUrl).replace(/\/+$/, '');

    /**
     * Base64url of the request UUID's 16 raw bytes: 36 hex characters become 22,
     * taking the link from 97 characters to 60. Mirrors src/lib/shortLink.ts —
     * keep the two in step or the links resolve to nothing.
     */
    const shortCode = (uuid: string): string | null => {
      const hex = uuid.replace(/-/g, '');
      if (!/^[0-9a-f]{32}$/i.test(hex)) return null;
      let binary = '';
      for (let i = 0; i < 32; i += 2) {
        binary += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
      }
      return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    };

    const DEFAULT_EMAIL_TEMPLATE =
      "Hi {firstName}, thanks for staying at {locationName}! If you have a moment, we'd love to hear how it went: {reviewLink}";
    type TemplateType = 'email' | 'sms' | 'sms_reminder' | 'checkin';

    /** The owner's stored wording for a channel, or nothing. */
    const storedTemplate = (location: any, type: TemplateType): string | null => {
      const rows = Array.isArray(location?.message_templates) ? location.message_templates : [];
      return rows.find((t: any) => t?.type === type)?.template_text || null;
    };

    /** The email wording; the standard one when no row exists yet. */
    const templateFor = (location: any, type: 'email'): string =>
      storedTemplate(location, type) || DEFAULT_EMAIL_TEMPLATE;

    /**
     * A guest's text: in Swedish to a Swedish number, English otherwise, in the
     * owner's own words if they wrote some. The wording stays GSM-7 so it bills
     * as one segment.
     */
    const textFor = (
      kind: 'initial' | 'reminder' | 'google' | 'checkin', location: any, customer: any,
      link: string, extra: { stored?: string | null; stopLink?: string; question?: 'arrival' | 'first_night' | 'general' } = {},
    ): string => composeText({
      kind, stored: extra.stored ?? null,
      language: guestLanguage(toE164(customer?.phone, location?.timezone)),
      firstName: customer?.first_name || '', locationName: location?.name || '',
      reviewLink: link, stopLink: extra.stopLink, question: extra.question,
    });

    /** Digits-only phone key, so +1 (555) 010-0 and +15550100 match. */
    const phoneKey = (phone: string | null | undefined): string =>
      (phone || '').replace(/\D/g, '');

    const { data: optOuts, error: optOutError } = await supabase
      .from('opt_outs')
      .select('email, phone');

    if (optOutError) {
      console.error("[process-reviews] Error fetching opt-outs:", optOutError);
      throw optOutError;
    }

    const optedOutEmails = new Set(
      (optOuts || []).map(o => o.email?.toLowerCase()).filter(Boolean),
    );
    // Phone opt-outs were previously loaded but never checked, so guests who
    // unsubscribed kept receiving SMS.
    const optedOutPhones = new Set(
      (optOuts || []).map(o => phoneKey(o.phone)).filter(p => p.length > 0),
    );
    console.log(`[process-reviews] Loaded ${optedOutEmails.size} opted-out emails, ${optedOutPhones.size} opted-out phones.`);

    /**
     * Has the guest actually left?
     *
     * Every OTA export is forward-looking — a Booking.com or Airbnb reservations
     * download is mostly stays that have not happened yet. Phase 1 only ever
     * asked whether a stay was *too old* (>14 days) and treated everything else
     * as ready, so the first import an owner ever did sent "thanks for staying"
     * to guests who had not arrived. Phase 3 learned this in migration 0022 and
     * compares calendar days at the property; Phases 1 and 2 now do the same.
     *
     * Compared as calendar days, not instants: checkout_date holds midnight UTC
     * of the date the host typed. Post-stay messages may start on checkout day;
     * the database decides the hour (message_send_is_due: 3 hours after the
     * property's usual checkout time, before 20:00) and re-checks it at claim.
     */
    const hasCheckedOut = (order: any, location: any): boolean => {
      const checkoutDay = utcDateOnly(order?.checkout_date);
      // Missing checkout dates cannot establish that the stay has finished.
      if (!checkoutDay) return false;
      return checkoutDay <= localDateFor(location?.timezone);
    };

    // Manual calls check one account. Automatic selection and every channel's
    // claim check billing in SQL, avoiding a truncated global account allowlist.
    const canSend = async (location: any): Promise<boolean> => {
      // EGRESS-COST: low — one owning account, only for a manual send.
      const { data, error } = await supabase.from('accounts').select('id')
        .eq('id', location?.account_id).in('subscription_status', ['active', 'trialing']).limit(1);
      if (error) throw error;
      return !!data?.some(account => account.id === location?.account_id);
    };

    const dueCandidates = async (phase: 'initial' | 'reminder' | 'midstay' | 'arrival'):
      Promise<{ request_id: string; order_id: string }[]> => {
      // EGRESS-COST: low — fixed work batch, at most 50 IDs, not a guest-list
      // pagination loop. Eligibility/fairness are evaluated BEFORE the limit.
      const { data, error } = await supabase.rpc('select_due_guest_messages', {
        p_phase: phase, p_email_ready: !!resendApiKey && !!resendFromEmail,
        p_sms_ready: textsReady, p_limit: 50,
      });
      if (error) throw error; // Never fall back to the old unfiltered first page.
      if (!Array.isArray(data) || data.length > 50 || data.some(row =>
        typeof row?.request_id !== 'string' || typeof row?.order_id !== 'string')) {
        throw new Error('Invalid scheduled candidate response; sending stopped.');
      }
      return data;
    };


    type ChannelOutcome = {
      status: 'accepted' | 'failed' | 'skipped' | 'configuration_error';
      reason?: string;
      providerId?: string;
      reused?: boolean;
      recordingFailed?: boolean;
    };

    // Twilio reports delivered or failed here; a failed text then goes by email.
    const textStatusUrl = `${supabaseUrl.replace(/\/+$/, '')}/functions/v1/twilio-status`;

    // Every phase uses the same acceptance rules. HTTP success is not delivery:
    // retain the provider ID and expose per-channel outcomes to manual callers.
    // One message goes by one channel: the next is tried only when the first
    // certainly did not reach the guest (see sendInOrder).
    const sendChannels = async (
      orderId: string, requestId: string, phase: 'initial' | 'reminder' | 'midstay' | 'arrival',
      location: any, customer: any, subject: string, emailText: string, smsText: string,
      emailHtml?: string,
    ): Promise<{ email: ChannelOutcome; sms: ChannelOutcome }> => {
      const textTo = toE164(customer.phone, location.timezone);
      const textTarget = textCountry(textTo);
      const sendChannel = async (channel: 'email' | 'sms'): Promise<ChannelOutcome> => {
        const enabled = channel === 'email' ? location.enable_email !== false : location.enable_sms !== false;
        const destination = channel === 'email' ? customer.email?.trim() : customer.phone?.trim();
        if (!enabled) return { status: 'skipped', reason: 'channel_disabled' };
        if (!destination) return { status: 'skipped', reason: 'missing_destination' };
        if (channel === 'sms' && (optedOutPhones.has(phoneKey(destination))
          || (textTo && optedOutPhones.has(phoneKey(textTo))))) {
          return { status: 'skipped', reason: 'phone_opted_out' };
        }
        // A number we cannot read for certain, or a country where a sender name
        // does not reach phones: the guest gets email instead.
        if (channel === 'sms' && (!textTo || !textTarget)) {
          return { status: 'skipped', reason: 'cannot_text_number' };
        }
        const configured = channel === 'email' ? !!resendApiKey && !!resendFromEmail : textsReady;
        if (!configured) return { status: 'configuration_error', reason: 'missing_credentials' };

        // Durable, non-expiring guard, shared by manual sends and cron workers.
        // A lost claim response must fail closed too: the claim may have committed.
        const claimToken = crypto.randomUUID();
        try {
          // EGRESS-COST: low — one stay/channel claim and a bounded JSON result.
          const { data: claim, error } = await supabase.rpc('claim_message_send', {
            p_order_id: orderId, p_request_id: requestId, p_phase: phase, p_channel: channel,
            p_claim_token: claimToken, p_destination: destination, p_manual: !!specificRequestId,
          });
          if (error || !claim || typeof claim.claimed !== 'boolean') {
            return { status: 'failed', reason: 'claim_unavailable' };
          }
          if (!claim.claimed) {
            // Accepted earlier, then reported undelivered: the backup channel may go.
            if (claim.reason === 'delivery_failed') return { status: 'failed', reason: 'delivery_failed' };
            // This guest already had this message today, for another stay. Not
            // a failure, and never a reason to try the other channel.
            if (claim.reason === 'duplicate_recent') return { status: 'skipped', reason: 'duplicate_recent' };
            if (claim.state === 'accepted' && typeof claim.providerId === 'string' && claim.providerId.trim()) {
              return { status: 'accepted', providerId: claim.providerId, reused: true, reason: 'already_accepted' };
            }
            return { status: 'failed', reason: claim.reason || 'previous_attempt_requires_review' };
          }
        } catch {
          return { status: 'failed', reason: 'claim_unavailable' };
        }

        let outcome: ChannelOutcome;
        try {
          let response: Response;
          if (channel === 'email') {
            response = await fetch('https://api.resend.com/emails', {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${resendApiKey}`, 'Content-Type': 'application/json',
                // Provider-side defense in depth; the durable DB guard outlives
                // Resend's 24-hour key retention. Never rely on the key alone.
                'Idempotency-Key': `reviewsail/${orderId}/${phase}/${channel}`,
              },
              signal: AbortSignal.timeout(15000),
              body: JSON.stringify(guestEmail({
                locationName: location.name, fromEmail: resendFromEmail, contactEmail: location.recovery_email,
                to: destination, subject, text: emailText, html: emailHtml,
              })),
            });
          } else {
            response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${twilioAccountSid}/Messages.json`, {
              method: 'POST',
              headers: {
                Authorization: `Basic ${btoa(`${twilioAccountSid}:${twilioAuthToken}`)}`,
                'Content-Type': 'application/x-www-form-urlencoded',
              },
              body: new URLSearchParams({
                From: senderNameFor(location.sms_sender_name, location.name), To: textTo!, Body: smsText,
                StatusCallback: textStatusUrl,
              }).toString(),
              signal: AbortSignal.timeout(15000),
            });
          }
          if (!response.ok) {
            console.error(`[process-reviews] ${channel} provider rejected request: HTTP ${response.status}`);
            // 21610: the guest has blocked this sender. Record it so nothing
            // reaches them again, by any channel, and send no email instead.
            const blocked = channel === 'sms' && response.status === 400
              && (await response.json().catch(() => null))?.code === 21610;
            if (blocked) await supabase.from('opt_outs').insert({ phone: textTo }).then(() => {}, () => {});
            // 5xx/408 can follow provider-side acceptance, so treat as unknown.
            outcome = { status: 'failed', reason: blocked ? 'phone_opted_out'
              : response.status >= 500 || response.status === 408 ? 'outcome_unknown' : 'provider_rejected' };
          } else {
            const payload = await response.json();
            const providerId = channel === 'email' ? payload?.id : payload?.sid;
            if (channel === 'sms' && ['failed', 'undelivered', 'canceled'].includes(payload?.status)) {
              outcome = { status: 'failed', reason: 'provider_rejected' };
            } else if (typeof providerId !== 'string' || !providerId.trim()) {
              outcome = { status: 'failed', reason: 'outcome_unknown' };
            } else {
              outcome = { status: 'accepted', providerId };
            }
          }
        } catch {
          // A timeout/malformed response can follow acceptance. Never claim
          // delivery or suggest immediate repeated clicks in this case.
          outcome = { status: 'failed', reason: 'outcome_unknown' };
        }

        try {
          // EGRESS-COST: low — acceptance, request state and one phase event
          // commit atomically. A failure retains the original no-retry claim.
          const { data: recorded, error } = await supabase.rpc('finish_message_send', {
            p_order_id: orderId, p_phase: phase, p_channel: channel, p_claim_token: claimToken,
            p_state: outcome.status === 'accepted' ? 'accepted'
              : outcome.reason === 'provider_rejected' ? 'rejected' : 'unknown',
            p_provider_id: outcome.providerId ?? null, p_reason: outcome.reason ?? null,
          });
          if (error || recorded !== true) return { ...outcome, recordingFailed: true };
        } catch {
          return { ...outcome, recordingFailed: true };
        }
        if (channel === 'sms' && outcome.status === 'accepted') {
          // The cost log, per property through the stay. An estimate: Twilio's
          // final price can differ a little.
          const segments = textSegments(smsText);
          await supabase.from('message_send_attempts').update({
            destination_country: textTarget!.iso, segments,
            cost_estimate_usd: estimateTextCost(textTarget!.iso, segments),
          }).eq('order_id', orderId).eq('phase', phase).eq('channel', 'sms').eq('claim_token', claimToken)
            .then(() => {}, () => {});
        }
        return outcome;
      };
      // Each channel has its own guard. A partial result never re-sends an
      // accepted channel, even if another worker selected this stay earlier.
      return await sendInOrder(channelOrder(phase), sendChannel) as { email: ChannelOutcome; sms: ChannelOutcome };
    };

    const hasAcceptance = (channels: { email: ChannelOutcome; sms: ChannelOutcome }) =>
      Object.values(channels).some(channel => channel.status === 'accepted');
    const hasNewAcceptance = (channels: { email: ChannelOutcome; sms: ChannelOutcome }) =>
      Object.values(channels).some(channel => channel.status === 'accepted' && !channel.reused);
    const unsuccessfulStatus = (channels: { email: ChannelOutcome; sms: ChannelOutcome }) =>
      Object.values(channels).some(channel => channel.recordingFailed) ? 'recording_failed'
        : Object.values(channels).some(channel => ['claim_unavailable', 'previous_attempt_requires_review',
          'historical_send_requires_review'].includes(channel.reason || '')) ? 'send_held'
        : Object.values(channels).some(channel => channel.reason === 'not_eligible') ? 'eligibility_changed'
        : Object.values(channels).some(channel => channel.reason === 'duplicate_recent') ? 'duplicate_skipped'
        : Object.values(channels).some(channel => channel.status === 'failed') ? 'send_failed'
        : Object.values(channels).some(channel => channel.status === 'configuration_error') ? 'configuration_error'
        : 'send_skipped';

    // --- PHASE 1: PROCESS PENDING REVIEW REQUESTS ---
    let query = supabase
      .from('review_requests')
      .select(`
        id,
        orders (
          id,
          checkout_date,
          source,
          locations (
            id,
            account_id,
            name,
            google_place_url,
            enable_email,
            enable_sms,
            preferred_send_hour,
            timezone,
            recovery_email,
            photo_path,
            sms_sender_name,
            message_templates ( type, template_text )
          ),
          customers (
            id,
            first_name,
            last_name,
            email,
            phone
          )
        )
      `);

    /**
     * Statuses a manual resend may target. Mirrors RESENDABLE_STATUSES in
     * src/context/ReviewSailContext.tsx — keep the two in step.
     *
     * Single-request mode previously applied no status filter at all, so the
     * dashboard's resend button would re-send to a guest who had clicked
     * "Already left us a review? We won't contact you again", and flip the row
     * back to 'sent'. `opted_out` was caught further down by the opt-out table
     * check, but `already_reviewed` was not caught anywhere.
     */
    const RESENDABLE_STATUSES = ['pending', 'sent'];

    if (specificRequestId) {
      query = query.eq('id', specificRequestId).in('status', RESENDABLE_STATUSES);
    } else {
      const candidates = await dueCandidates('initial');
      // 'sent' only for an email backup after a failed text; the database decides.
      query = query.in('status', ['pending', 'sent']).in('id', candidates.map(row => row.request_id)).order('id').limit(50);
    }

    const { data: pendingRequests, error: fetchError } = await query;

    if (fetchError) {
      console.error("[process-reviews] Error fetching requests:", fetchError);
      throw fetchError;
    }

    // Ownership was already verified above, so an empty result here means the
    // row exists but is not resendable. Say so plainly — reporting a no-op as a
    // successful send is what put a tick next to "resent" on guests who had
    // opted out.
    if (specificRequestId && (!pendingRequests || pendingRequests.length === 0)) {
      console.log(`[process-reviews] Refusing resend of ${specificRequestId}: not in a resendable state.`);
      return new Response(JSON.stringify({
        error: "This guest has already responded or opted out, so the invite can't be sent again.",
      }), {
        status: 409,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const processedResults = [];

    if (pendingRequests && pendingRequests.length > 0) {
      console.log(`[process-reviews] Found ${pendingRequests.length} candidate requests to evaluate.`);

      for (const request of pendingRequests) {
        const order = request.orders as any;
        const location = order?.locations;
        const customer = order?.customers;

        if (!order || !location || !customer) {
          console.error(`[process-reviews] Incomplete data for request ${request.id}`);
          if (specificRequestId) processedResults.push({ id: request.id, status: 'incomplete_data' });
          continue;
        }

        if (!specificRequestId && order.source === 'reviewsail_test') continue;

        if (order.checkout_date) {
          const checkoutDate = utcDateOnly(order.checkout_date);
          const fourteenDaysAgo = addDays(localDateFor(location.timezone), -14);

          if (checkoutDate && checkoutDate < fourteenDaysAgo) {
            console.log(`[process-reviews] Suppressing request ${request.id} as expired.`);
            await supabase.from('review_requests').update({ status: 'expired' }).eq('id', request.id);
            processedResults.push({ id: request.id, type: 'pending', status: 'expired' });
            continue;
          }
        }

        // Stay is still ahead of the guest. Leave it pending — it becomes
        // sendable on checkout day, at the hour the database allows.
        if (!hasCheckedOut(order, location)) {
          if (specificRequestId) processedResults.push({ id: request.id, status: 'not_due' });
          console.log(`[process-reviews] Request ${request.id} checks out ${utcDateOnly(order.checkout_date)}; holding until after checkout.`);
          continue;
        }

        // A manual resend from the dashboard still respects billing — the
        // button is only reachable by an account that can see the dashboard,
        // but the plan is what authorises the send.
        // Except the owner's own test email, which may show them the guest
        // message before they pay; the database re-checks and limits it.
        if (specificRequestId && !isOwnTestSend(order, customer, callerEmail) && !await canSend(location)) {
          if (specificRequestId) processedResults.push({ id: request.id, status: 'billing_blocked' });
          console.log(`[process-reviews] Request ${request.id} held: account ${location.account_id} has no active plan.`);
          continue;
        }

        // No hour check here: automatic candidates come from the database,
        // which allows checkout afternoons outside the usual sending hours and
        // re-checks the hour when each channel is claimed.

        const emailLower = customer.email?.toLowerCase();
        if (emailLower && optedOutEmails.has(emailLower)) {
          console.log(`[process-reviews] STRICT COMPLIANCE: Skipping request ${request.id} — customer opted out.`);
          await supabase.from('review_requests').update({ status: 'opted_out' }).eq('id', request.id);
          processedResults.push({ id: request.id, type: 'pending', status: 'opted_out_skipped' });
          continue;
        }

        // Carries the request, not the address. The address used to travel in
        // the query string, which meant anyone could unsubscribe anyone simply
        // by editing the link.
        const unsubUrl = `${appUrl}/unsubscribe?request_id=${request.id}`;
        const alreadyReviewedUrl = `${appUrl}/already-reviewed?request_id=${request.id}`;
        const feedbackGateUrl = `${appUrl}/feedback-gate?request_id=${request.id}`;
        const code = shortCode(request.id);
        const smsReviewLink = code ? `${appUrl}/r/${code}` : feedbackGateUrl;

        // One button, to the private page. The public review is asked for in
        // the second message.
        const invite = composeInviteEmail({
          template: templateFor(location, 'email'),
          firstName: customer.first_name || '', lastName: customer.last_name || '',
          locationName: location.name || '',
          reviewUrl: feedbackGateUrl, unsubscribeUrl: unsubUrl,
          alreadyReviewedUrl: publicReviewUrl(location.google_place_url) ? undefined : alreadyReviewedUrl,
          photoUrl: storedPhotoUrl(supabaseUrl, location.photo_path),
        });
        const emailMessage = invite.text;

        // One link, to the private page, which also has a Stop messages link:
        // a sender name cannot receive a STOP reply.
        const smsMessage = textFor('initial', location, customer, smsReviewLink, { stored: storedTemplate(location, 'sms') });

        // SMS bills per 160-character segment, so length is a cost signal worth
        // having in the logs.
        console.log(`[process-reviews] Request ${request.id} composed | EMAIL(${emailMessage.length}) | SMS(${smsMessage.length})`);

        const channels = await sendChannels(
          order.id, request.id, 'initial',
          location, customer, invite.subject, emailMessage, smsMessage,
          invite.html,
        );
        if (!hasAcceptance(channels) || Object.values(channels).some(channel => channel.recordingFailed)) {
          processedResults.push({ id: request.id, type: 'pending', status: unsuccessfulStatus(channels), channels });
          continue;
        }

        // Status/events were committed by the per-channel completion RPC.
        processedResults.push({
          id: request.id,
          type: 'pending',
          status: hasNewAcceptance(channels) ? 'sent' : 'already_sent',
          channels,
          // Single-request mode is the "send a test to myself" path, so hand
          // back exactly what was composed. Omitted for the bulk cron sweep,
          // which would otherwise dump every guest's message into the log.
          ...(specificRequestId
            ? {
                emailPreview: channels.email.status === 'accepted' ? emailMessage : null,
                // Suppressed rather than composed-and-sent, so the caller can
                // tell an opt-out apart from a missing Twilio credential.
                smsPreview: channels.sms.status === 'accepted' ? smsMessage : null,
                smsSuppressedReason: channels.sms.reason ?? null,
              }
            : {}),
        });
      }
    }

    // --- PHASE 2: THE SECOND MESSAGE ---
    // The Google invitation for every guest, or a reminder where there is no link.
    if (!specificRequestId) {
      // The database decides when each kind is due: the morning after the first
      // message for the Google reminder, three days on for a private one.
      const reminderKeys = await dueCandidates('reminder');

      const { data: sentRequests, error: fetchSentError } = await supabase
        .from('review_requests')
        .select(`
          id,
          status,
          sent_at,
          orders (
            id,
            checkout_date,
            source,
            locations (
              id,
              account_id,
              name,
              google_place_url,
              enable_email,
              enable_sms,
              preferred_send_hour,
              timezone,
              recovery_email,
              photo_path,
              sms_sender_name,
              message_templates ( type, template_text )
            ),
            customers (
              id,
              first_name,
              last_name,
              email,
              phone
            )
          )
        `)
        .in('status', ['sent', 'clicked', 'private_feedback'])
        .not('sent_at', 'is', null)
        .in('id', reminderKeys.map(row => row.request_id)).order('id').limit(50);

      if (fetchSentError) {
        console.error("[process-reviews] Error fetching sent requests for reminders:", fetchSentError);
      } else if (sentRequests && sentRequests.length > 0) {
        console.log(`[process-reviews] Found ${sentRequests.length} candidate requests for reminders.`);

        const requestIds = sentRequests.map(r => r.id);
        const { data: events, error: eventsError } = await supabase
          .from('message_events')
          .select('request_id, event_type')
          .in('request_id', requestIds);

        if (eventsError) {
          console.error("[process-reviews] Error fetching message events:", eventsError);
        } else {
          const eventsMap = new Map<string, string[]>();
          (events || []).forEach(evt => {
            const arr = eventsMap.get(evt.request_id) || [];
            arr.push(evt.event_type);
            eventsMap.set(evt.request_id, arr);
          });

          for (const request of sentRequests) {
            const requestEvents = eventsMap.get(request.id) || [];
            const order = request.orders as any;
            const location = order?.locations;
            const customer = order?.customers;
            const googleUrl = publicReviewUrl(location?.google_place_url);
            const kind = followUpKind({
              status: request.status, googleUrl, clicked: requestEvents.includes('clicked'),
            });

            // A stay whose reminder was sent comes back only when that one
            // bounced or went undelivered; the database decides that, and the
            // claim refuses anything else. Skipping every 'reminder_sent' here
            // kept the backup from ever going, while the stay kept a place in
            // the batch of 50 at every sending hour until it aged out.
            if (kind) {
              if (!order || !location || !customer || order.source === 'reviewsail_test') continue;

              if (order.checkout_date) {
                const checkoutDate = utcDateOnly(order.checkout_date);
                const fourteenDaysAgo = addDays(localDateFor(location.timezone), -14);
                if (checkoutDate && checkoutDate < fourteenDaysAgo) {
                  console.log(`[process-reviews] Expiring reminder for request ${request.id}.`);
                  await supabase.from('review_requests').update({ status: 'expired' }).eq('id', request.id).eq('status', 'sent');
                  continue;
                }
              }

              // Same gate as Phase 1: never chase a review for a stay that has
              // not finished.
              if (!hasCheckedOut(order, location)) continue;

              const preferredHour = location.preferred_send_hour ?? 10;
              const reminderHour = localHourFor(location.timezone);
              if (reminderHour < preferredHour || reminderHour >= Math.min(preferredHour + 4, 24)) continue;

              const emailLower = customer.email?.toLowerCase();
              if (emailLower && optedOutEmails.has(emailLower)) {
                await supabase.from('review_requests').update({ status: 'opted_out' }).eq('id', request.id).eq('status', 'sent');
                continue;
              }

              const unsubUrl = `${appUrl}/unsubscribe?request_id=${request.id}`;
              const alreadyReviewedUrl = `${appUrl}/already-reviewed?request_id=${request.id}`;
              const feedbackGateUrl = `${appUrl}/feedback-gate?request_id=${request.id}`;
              const code = shortCode(request.id);
              const smsReviewLink = code ? `${appUrl}/r/${code}` : feedbackGateUrl;

              const email = {
                firstName: customer.first_name || '', locationName: location.name || '',
                alreadyReviewedUrl, unsubscribeUrl: unsubUrl,
                photoUrl: storedPhotoUrl(supabaseUrl, location.photo_path),
              };
              // Through ReviewSail, so a tap is recorded and no further reminder follows.
              const googleLink = code ? `${appUrl}/g/${code}` : googleUrl!;
              const followUp = kind === 'google'
                ? composeShareEmail({ ...email, googleUrl: googleLink })
                : composeInviteEmail({
                    ...email, template: templateFor(location, 'email'),
                    lastName: customer.last_name || '', reviewUrl: feedbackGateUrl, reminder: true,
                  });

              // No "[Reminder]" prefix on SMS — it wastes 11 of 160 characters
              // and reads oddly in a text. The reminder template says it in prose.
              const smsMessage = textFor(kind === 'google' ? 'google' : 'reminder', location, customer,
                kind === 'google' ? googleLink : smsReviewLink,
                { stored: storedTemplate(location, 'sms_reminder'), stopLink: code ? `${appUrl}/u/${code}` : unsubUrl });

              const channels = await sendChannels(
                order.id, request.id, 'reminder',
                location, customer, followUp.subject, followUp.text, smsMessage,
                followUp.html,
              );
              if (!hasAcceptance(channels) || Object.values(channels).some(channel => channel.recordingFailed)) {
                processedResults.push({ id: request.id, type: 'reminder', status: unsuccessfulStatus(channels), channels });
                continue;
              }

              processedResults.push({ id: request.id, type: 'reminder', status: 'reminder_sent', channels });
            }
          }
        }
      }
    }

    // --- PHASE 3: MID-STAY CHECK-IN ---
    if (!specificRequestId) {
      console.log("[process-reviews] Starting Phase 3: Mid-stay check-in");

      // SQL filters local timing, cancellation, suppression and existing claims
      // before choosing a fair, fixed-size batch. Fetch details only for it.
      for (const phase of ['arrival', 'midstay'] as const) {
        const midstayKeys = await dueCandidates(phase);
        if (!midstayKeys.length) continue;

        const { data: midstayCandidates, error: midstayFetchError } = await supabase
          .from('orders')
          .select(`
            id,
            checkin_date,
            source,
            checkout_date,
            customer_id,
            location_id,
            customers (
              id,
              first_name,
              last_name,
              email,
              phone
            ),
            locations (
              id,
              account_id,
              name,
              midstay_enabled,
              midstay_day,
              checkin_schedule,
              preferred_send_hour,
              timezone,
              recovery_email,
              photo_path,
              enable_email,
              enable_sms,
              sms_sender_name,
              message_templates ( type, template_text )
            ),
            review_requests (
              id
            )
          `)
          .eq('status', 'completed')
          .not('checkin_date', 'is', null)
          .in('id', midstayKeys.map(row => row.order_id)).order('id').limit(50);

        if (midstayFetchError) {
          console.error("[process-reviews] Error fetching mid-stay candidates:", midstayFetchError);
        } else if (midstayCandidates && midstayCandidates.length > 0) {
          console.log(`[process-reviews] Found ${midstayCandidates.length} mid-stay candidates to evaluate.`);

          for (const order of midstayCandidates) {
            if ((order as any).source === 'reviewsail_test') continue;
            const customer = (order as any).customers;
            const location = (order as any).locations;
            const reviewRequests = (order as any).review_requests;

            if (!customer || !location) {
              console.warn(`[process-reviews] Mid-stay: Incomplete data for order ${order.id}, skipping.`);
              continue;
            }

            const selectedRequestId = midstayKeys.find(row => row.order_id === order.id)?.request_id;
            const reviewRequest = Array.isArray(reviewRequests)
              ? reviewRequests.find((row: { id: string }) => row.id === selectedRequestId)
              : null;

            if (!reviewRequest) {
              console.warn(`[process-reviews] Mid-stay: No review_request found for order ${order.id}, skipping.`);
              continue;
            }

            if (location.midstay_enabled === false) {
              console.log(`[process-reviews] Mid-stay: Location "${location.name}" has mid-stay disabled, skipping order ${order.id}.`);
              continue;
            }

            const emailLower = customer.email?.toLowerCase();
            if (emailLower && optedOutEmails.has(emailLower)) {
              console.log(`[process-reviews] Mid-stay: Customer opted out, skipping order ${order.id}.`);
              continue;
            }

            // The SQL selector and locked send claim share the property-local schedule.
            const helpLink = `${appUrl}/help/stay/${shortCode(reviewRequest.id)}`;
            const prompt = phase === 'arrival' ? "How are you settling in?" : "How was your first night?";
            const wording = location.checkin_schedule ? prompt : "How is your stay going?";
            // A text message stays one short line; the email gets the photo and a button.
            const question = !location.checkin_schedule ? 'general' : phase === 'arrival' ? 'arrival' : 'first_night';
            // The host's own wording, if they wrote some; ReviewSail still adds the link.
            const ownWording = ownCheckinWording(storedTemplate(location, 'checkin'));
            const guest = { firstName: customer.first_name || '', locationName: location.name || '', question } as const;
            const midstaySmsText = ownWording
              ? checkinText({ ...guest, own: ownWording, link: helpLink,
                  language: guestLanguage(toE164(customer.phone, location.timezone)) })
              : textFor('checkin', location, customer, helpLink, { question });
            const checkin = composeCheckinEmail({
              firstName: customer.first_name || '', locationName: location.name || '', question: wording,
              helpUrl: helpLink, photoUrl: storedPhotoUrl(supabaseUrl, location.photo_path),
              ownWords: ownWording ? fillCheckin(ownWording, guest) : undefined,
            });

            // One channel per check-in: a text where the number can be texted, else email.
            const channels = await sendChannels(
              order.id, reviewRequest.id, phase,
              location, customer, checkin.subject, checkin.text, midstaySmsText,
              checkin.html,
            );
            if (!hasAcceptance(channels) || Object.values(channels).some(channel => channel.recordingFailed)) {
              processedResults.push({ id: order.id, type: phase, status: unsuccessfulStatus(channels), channels });
              continue;
            }

            processedResults.push({ id: order.id, type: phase, status: phase === 'arrival' ? 'arrival_sent' : 'midstay_checkin_sent', channels });
          }
        }
      }
    }

    console.log(`[process-reviews] Successfully completed processing. Total actions logged: ${processedResults.length}`);
    await recordSweep?.(true).catch(() => {});

    const singleResult = specificRequestId ? processedResults.find(result => result.id === specificRequestId) : null;
    const singleSuccess = singleResult?.status === 'sent';
    const errors: Record<string, string> = {
      recording_failed: 'A provider may have accepted the message, but recording the result failed. Do not resend; check the provider logs.',
      already_sent: 'This invite was already accepted by a provider. No duplicate was sent. Delivery is not yet confirmed.',
      send_held: 'Sending is paused because a previous attempt may already have sent this message, or its safety record is unavailable. Check the provider logs. Recorded attempts are never automatically retried.',
      eligibility_changed: 'Nothing more was sent: this stay, account, channel or guest is no longer eligible. Refresh the page.',
      configuration_error: 'Sending is not configured for the available contact channels.',
      send_skipped: 'Nothing was sent: channels are disabled, contact details are missing, or the phone has opted out.',
      duplicate_skipped: 'Nothing was sent: this guest got the same message for another stay in the last day.',
      send_failed: 'Provider acceptance could not be confirmed. Check the provider logs before retrying.',
      billing_blocked: 'Nothing was sent: this account needs an active plan.',
      not_due: 'Nothing was sent: this stay has not checked out yet.',
      expired: 'Nothing was sent: this request is outside the sending window.',
      opted_out_skipped: 'Nothing was sent: this guest has opted out.',
      incomplete_data: 'Nothing was sent: this request has incomplete stay or guest data.',
    };
    return new Response(JSON.stringify({
      success: specificRequestId ? singleSuccess : true,
      ...(specificRequestId && !singleSuccess ? { error: errors[singleResult?.status ?? ''] || 'No message was accepted for sending.' } : {}),
      processed: processedResults.length,
      results: processedResults
    }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: specificRequestId && !singleSuccess ? 409 : 200,
    });

  } catch (error: any) {
    console.error("[process-reviews] Unexpected error processing requests:", error);
    await recordSweep?.(false).catch(() => {});
    return new Response(JSON.stringify({ error: error.message }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 500,
    });
  }
})
