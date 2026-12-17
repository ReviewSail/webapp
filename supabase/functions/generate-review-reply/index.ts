import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import Anthropic from 'npm:@anthropic-ai/sdk@1.18.0';
import { DraftFailure, createReplyHandler } from './handler.ts';

const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
// The caller's own token, so row-level security decides which properties they see.
const asUser = (authorization: string) => createClient(supabaseUrl, anonKey, {
  global: { headers: { Authorization: authorization } },
  auth: { persistSession: false, autoRefreshToken: false },
});
// Only for the daily limit, which callers must not be able to reach.
const service = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const claude = apiKey ? new Anthropic({ apiKey, maxRetries: 1, timeout: 45_000 }) : null;

serve(createReplyHandler({ apiKey }, {
  async getUserId(authorization) {
    const { data } = await asUser(authorization).auth.getUser();
    return data.user?.id ?? null;
  },
  async property(authorization, locationId) {
    // EGRESS-COST: low — one row, two columns.
    const { data } = await asUser(authorization).from('locations').select('name, account_id').eq('id', locationId).maybeSingle();
    const name = data?.name?.trim();
    return name ? { name, accountId: data!.account_id } : null;
  },
  async takeAllowance(accountId) {
    // EGRESS-COST: low — one counter, answered with two values.
    const { data, error } = await service.rpc('take_daily_allowance', { p_account_id: accountId, p_kind: 'reply_draft' });
    if (error) throw new Error('Could not check the daily limit');
    return data;
  },
  async draft({ system, user }) {
    if (!claude) throw new DraftFailure('key_rejected');
    try {
      const response = await claude.messages.create({
        // Haiku: a few sentences of polite reply need speed, not depth (about $0.0003 a draft).
        model: 'claude-haiku-5-5',
        max_tokens: 4000,
        // A short reply needs little deliberation; low effort keeps it quick.
        output_config: { effort: 'low' },
        system,
        messages: [{ role: 'user', content: user }],
      });
      const text = response.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n');
      return { text, stopReason: response.stop_reason };
    } catch (error) {
      if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
        console.error('[generate-review-reply] Anthropic key was not accepted');
        throw new DraftFailure('key_rejected');
      }
      if (error instanceof Anthropic.RateLimitError || error instanceof Anthropic.InternalServerError
        || error instanceof Anthropic.APIConnectionError) {
        throw new DraftFailure('busy');
      }
      console.error('[generate-review-reply] Anthropic request failed', error instanceof Anthropic.APIError ? error.status : '');
      throw new DraftFailure('failed');
    }
  },
}));
