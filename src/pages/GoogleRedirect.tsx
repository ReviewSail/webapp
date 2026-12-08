import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { supabase } from '../integrations/supabase/client';
import { decodeShortId } from '../lib/shortLink';
import { safeReviewUrl } from '../lib/feedbackSubmission';
import { leavePage } from '../lib/leavePage';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Long enough for the tap to be saved, short enough that nobody waits on it.
const TAP_WAIT_MS = 1500;

/**
 * /g/:code, the Google button in the reminder email. Records the tap, so no
 * further reminder follows, then opens the property's own stored link. It never
 * goes anywhere else, whatever the address says.
 */
export default function GoogleRedirect() {
  const { code } = useParams<{ code: string }>();
  const requestId = code ? decodeShortId(code) : null;
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let stopped = false;
    (async () => {
      if (!requestId || !UUID.test(requestId)) { setUnavailable(true); return; }
      // EGRESS-COST: low — one public metadata row and one tiny write.
      const { data, error } = await supabase
        .rpc('get_guest_feedback_context_v2', { p_mode: 'request', p_target_id: requestId }).maybeSingle();
      const url = error ? null : safeReviewUrl((data as { google_place_url?: string | null } | null)?.google_place_url);
      if (!url) { if (!stopped) setUnavailable(true); return; }
      await Promise.race([
        Promise.resolve(supabase.rpc('record_google_tap', { p_request_id: requestId })).catch(() => undefined),
        new Promise(done => setTimeout(done, TAP_WAIT_MS)),
      ]);
      if (!stopped) leavePage(url);
    })().catch(() => { if (!stopped) setUnavailable(true); });
    return () => { stopped = true; };
  }, [requestId]);

  return <main className="flex min-h-screen items-center justify-center bg-canvas px-4">
    <p role={unavailable ? 'alert' : 'status'} className="text-sm text-ink-muted">
      {unavailable ? 'This link is no longer available.' : 'Opening Google Maps…'}
    </p>
  </main>;
}
