import { useQuery } from '@tanstack/react-query';
import { Navigate, useParams } from 'react-router-dom';
import { supabase } from '../integrations/supabase/client';
import { guestPagePath, isGuestLinkCode } from '../lib/shortLink';
import FeedbackGate from './FeedbackGate';
import { Button } from '../components/ui/Button';

/**
 * /r/:code, the link in every guest message. A text writes it as
 * reviewsail.com/r/K7pQ2xMa9Z, which forwards here.
 *
 * A 10-character code is looked up (public.guest_links) and opens its page,
 * at that page's own address. The 22-character codes sent before short codes
 * hold the request id itself and open the feedback page, as they always did.
 */
export default function GuestLink() {
  const { code } = useParams<{ code: string }>();
  const short = isGuestLinkCode(code);
  const target = useQuery({
    queryKey: ['guestLink', code],
    enabled: short,
    queryFn: async (): Promise<string | null> => {
      // EGRESS-COST: low — one row: the request and the page this code opens.
      const { data, error } = await supabase.rpc('open_guest_link', { p_code: code }).maybeSingle();
      if (error) throw new Error('Unable to open this link.');
      const link = data as { request_id?: string; page?: string } | null;
      return link?.request_id && link.page ? guestPagePath(link.page, link.request_id) : null;
    },
  });

  if (!short) return <FeedbackGate />;
  if (target.data) return <Navigate to={target.data} replace />;

  return <main className="flex min-h-screen items-center justify-center bg-canvas px-4">
    {target.isPending ? <p role="status" className="text-sm text-ink-muted">Opening…</p>
      : target.isError ? <div className="space-y-3 text-center">
        <p role="alert">This link didn’t open. Please try again.</p>
        <Button size="lg" onClick={() => void target.refetch()} disabled={target.isFetching}>Try again</Button>
      </div>
        : <p role="alert" className="text-sm text-ink-muted">This link is not valid.</p>}
  </main>;
}
