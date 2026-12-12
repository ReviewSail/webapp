import { useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import * as Dialog from '@radix-ui/react-dialog';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Camera, CheckCircle2, MessageSquarePlus, X } from 'lucide-react';
import { supabase } from '../integrations/supabase/client';
import { useAuth } from '../context/AuthContext';
import { useReviewSail } from '../context/ReviewSailContext';
import { readFunctionError } from '../lib/functionError';
import { propertyLabel } from '../lib/setupFocus';
import { cn } from '../lib/utils';
import {
  FEEDBACK_KINDS,
  MAX_FEEDBACK_LENGTH,
  appFeedbackKey,
  asksWhatExpected,
  buildFeedbackPayload,
  canSendFeedback,
  describeDevice,
  pageName,
  shrinkPhoto,
  type FeedbackKind,
} from '../lib/appFeedback';
import { Button } from './ui/Button';

/**
 * The sidebar's "Feedback on the app" button and its form. Three things to
 * fill in at most; the page, property, device and version go along by
 * themselves so a note can be acted on without a follow-up question.
 */
export function AppFeedbackButton() {
  const { user } = useAuth();
  const { locations, activeLocationId } = useReviewSail();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<FeedbackKind | null>(null);
  const [message, setMessage] = useState('');
  const [expected, setExpected] = useState('');
  // One optional photo or screenshot, already shrunk to a small JPEG.
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState('');
  const photoInput = useRef<HTMLInputElement>(null);

  const pickPhoto = async (file: File | undefined) => {
    setPhotoError('');
    if (!file) return;
    try {
      setPhoto(await shrinkPhoto(file));
    } catch {
      setPhotoError("That photo couldn't be added. Try a different one.");
    } finally {
      if (photoInput.current) photoInput.current.value = '';
    }
  };

  const page = `${location.pathname}${location.search}`;
  const property = locations.find(item => item.id === activeLocationId);
  const prompt = FEEDBACK_KINDS.find(item => item.value === kind)?.prompt ?? 'What happened?';

  const send = useMutation({
    mutationFn: async () => {
      if (!kind) throw new Error('Pick what kind of feedback this is.');
      const body = buildFeedbackPayload({
        kind,
        message,
        expected,
        page,
        device: describeDevice(navigator.userAgent, window.innerWidth, window.innerHeight),
        version: `${__APP_VERSION__} (${__BUILD_SHA__.slice(0, 7)})`,
        locationId: activeLocationId,
        photo,
      });
      // EGRESS-COST: low — one small write (plus a shrunk photo), answered with an id.
      const { error } = await supabase.functions.invoke('send-app-feedback', { body });
      if (error) throw new Error(await readFunctionError(error, "Couldn't send your feedback. Try again."));
    },
    onSuccess: () => {
      setKind(null);
      setMessage('');
      setExpected('');
      setPhoto(null);
      void queryClient.invalidateQueries({ queryKey: appFeedbackKey(user?.id) });
    },
  });

  const openChange = (next: boolean) => {
    setOpen(next);
    // A thank-you shouldn't greet the next note. A half-written note is kept.
    if (!next && send.isSuccess) send.reset();
  };

  const startAnother = () => send.reset();

  const navigate = useNavigate();
  const seeAll = () => {
    openChange(false);
    navigate('/app-feedback');
  };

  return (
    <Dialog.Root open={open} onOpenChange={openChange}>
      <Dialog.Trigger asChild>
        <button
          type="button"
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-500 px-3 py-2.5 text-sm font-semibold text-white shadow-sm shadow-black/20 ring-1 ring-inset ring-white/15 transition-colors hover:bg-brand-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-300"
        >
          <MessageSquarePlus className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
          Feedback on the app
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[60] bg-brand-950/50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[60] max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-line bg-card p-5 shadow-float sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <Dialog.Title className="text-lg font-semibold text-ink">Feedback on the app</Dialog.Title>
              <Dialog.Description className="mt-0.5 text-sm text-ink-muted">
                Anything broken, confusing or missing. A few words is plenty.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button type="button" aria-label="Close" className="-mr-2 -mt-1 rounded-lg p-2 text-ink-muted hover:bg-canvas hover:text-ink">
                <X className="h-5 w-5" />
              </button>
            </Dialog.Close>
          </div>

          {send.isSuccess ? (
            <div className="py-6 text-center" role="status">
              <CheckCircle2 className="mx-auto h-10 w-10 text-positive" aria-hidden="true" />
              <p className="mt-3 text-base font-semibold text-ink">Sent. Thank you!</p>
              <p className="mt-1 text-sm text-ink-muted">It's saved with the page you were on.</p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <Button variant="secondary" onClick={startAnother}>Send another</Button>
                {/* A button that navigates itself, not a <Link>: in a real browser
                    the link inside this closing dialog closed it without
                    leaving the page. */}
                <Button variant="ghost" onClick={seeAll}>See all feedback</Button>
              </div>
            </div>
          ) : (
            <form
              className="mt-5 space-y-5"
              onSubmit={event => {
                event.preventDefault();
                if (canSendFeedback(kind, message) && !send.isPending) send.mutate();
              }}
            >
              <fieldset>
                <legend className="mb-2 text-sm font-medium text-ink">What kind?</legend>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {FEEDBACK_KINDS.map(item => {
                    const selected = kind === item.value;
                    return (
                      <label
                        key={item.value}
                        className={cn(
                          'flex cursor-pointer flex-col items-center gap-1 rounded-xl border px-2 py-2.5 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-500',
                          selected ? 'border-brand-600 bg-brand-50 font-medium text-brand-700' : 'border-line text-ink hover:bg-canvas'
                        )}
                      >
                        <input
                          type="radio"
                          name="feedback-kind"
                          value={item.value}
                          checked={selected}
                          onChange={() => setKind(item.value)}
                          className="sr-only"
                        />
                        <item.icon className={cn('h-5 w-5', selected ? 'text-brand-600' : 'text-ink-muted')} aria-hidden="true" />
                        {item.label}
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              <div>
                <label htmlFor="feedback-message" className="mb-1.5 block text-sm font-medium text-ink">{prompt}</label>
                <textarea
                  id="feedback-message"
                  value={message}
                  onChange={event => setMessage(event.target.value)}
                  maxLength={MAX_FEEDBACK_LENGTH}
                  rows={4}
                  placeholder={kind === 'broken' ? 'e.g. I tapped Send and nothing happened' : undefined}
                  className="w-full resize-y rounded-lg border border-line bg-card px-3 py-2 text-[16px] text-ink placeholder:text-ink-faint focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 sm:text-sm"
                />
              </div>

              {asksWhatExpected(kind) && (
                <div>
                  <label htmlFor="feedback-expected" className="mb-1.5 block text-sm font-medium text-ink">
                    What did you expect instead? <span className="font-normal text-ink-muted">(optional)</span>
                  </label>
                  <textarea
                    id="feedback-expected"
                    value={expected}
                    onChange={event => setExpected(event.target.value)}
                    maxLength={MAX_FEEDBACK_LENGTH}
                    rows={2}
                    className="w-full resize-y rounded-lg border border-line bg-card px-3 py-2 text-[16px] text-ink placeholder:text-ink-faint focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 sm:text-sm"
                  />
                </div>
              )}

              <div>
                <input
                  ref={photoInput}
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  aria-label="Add a photo"
                  tabIndex={-1}
                  onChange={event => { void pickPhoto(event.target.files?.[0]); }}
                />
                {photo ? (
                  <div className="flex items-center gap-3">
                    <img src={photo} alt="Photo to send" className="h-16 w-16 rounded-lg border border-line object-cover" />
                    <button
                      type="button"
                      onClick={() => setPhoto(null)}
                      className="text-sm font-medium text-ink-muted underline-offset-2 hover:text-ink hover:underline pointer-coarse:min-h-11"
                    >
                      Remove photo
                    </button>
                  </div>
                ) : (
                  <Button type="button" variant="secondary" icon={Camera} onClick={() => photoInput.current?.click()}>
                    Add a photo <span className="font-normal text-ink-muted">(optional)</span>
                  </Button>
                )}
                {photoError && <p role="alert" className="mt-1.5 text-sm text-critical">{photoError}</p>}
              </div>

              <p className="text-xs text-ink-muted">
                Sent along automatically: this page ({pageName(location.pathname)})
                {property ? `, ${propertyLabel(property.name)}` : ''} and your device.
              </p>

              {send.isError && (
                <p role="alert" className="rounded-lg bg-critical-soft px-3 py-2 text-sm text-critical">
                  {send.error.message}
                </p>
              )}

              <div className="flex justify-end gap-2">
                <Dialog.Close asChild>
                  <Button type="button" variant="ghost">Cancel</Button>
                </Dialog.Close>
                <Button type="submit" icon={MessageSquarePlus} loading={send.isPending} disabled={!canSendFeedback(kind, message)}>
                  Send feedback
                </Button>
              </div>
            </form>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
