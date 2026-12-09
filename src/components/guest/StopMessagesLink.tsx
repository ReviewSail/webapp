import { Link } from 'react-router-dom';
import { encodeRequestId } from '../../lib/shortLink';

/**
 * Texts come from a sender name, which cannot receive a STOP reply. So every
 * guest page a text links to carries this quiet way to stop all messages.
 */
export function StopMessagesLink({ requestId }: { requestId: string | null | undefined }) {
  const code = requestId ? encodeRequestId(requestId) : null;
  if (!code) return null;
  return (
    <p className="pt-6 text-center text-xs text-ink-faint">
      Don’t want more messages?{' '}
      <Link to={`/u/${code}`} className="underline hover:text-ink-muted">Stop messages</Link>
    </p>
  );
}
