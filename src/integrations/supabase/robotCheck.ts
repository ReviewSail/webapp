import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * The robot check (Cloudflare Turnstile) on every call that sends a password or
 * asks for a reset or confirmation email. Supabase checks the token on its side once "Captcha
 * protection" is on there; this only fetches it. It is off where
 * VITE_TURNSTILE_SITE_KEY is not set.
 *
 * When Cloudflare can't be reached the call goes out without a token, so it is
 * always the server that decides, never a blocked script.
 */

type Turnstile = {
  render(container: HTMLElement, options: Record<string, unknown>): string | undefined;
  remove(widgetId: string): void;
};

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
/** Without an answer by then, the call goes out without a token. */
const PATIENCE_MS = 10_000;
/** Longer once the person has been asked to do something. */
const PERSON_MS = 120_000;
const REFUSED = 'We couldn’t check that you’re not a robot. Turn off any ad blocker for this page, reload it and try again.';

const turnstile = () => (window as { turnstile?: Turnstile }).turnstile;
let loading: Promise<void> | null = null;

function loadScript(): Promise<void> {
  if (turnstile()) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => { script.remove(); reject(new Error('Robot check unavailable')); };
    document.head.append(script);
  }).finally(() => { loading = null; });
  return loading;
}

/** Cloudflare draws in here. Out of sight unless it needs the person. */
function makeBox(): HTMLElement {
  const box = document.createElement('div');
  box.dataset.robotCheck = '';
  box.setAttribute('role', 'status');
  box.className = 'fixed inset-x-4 bottom-4 z-[1000] mx-auto w-fit max-w-full rounded-xl border border-line bg-card p-4 text-sm text-ink shadow-lg';
  box.style.visibility = 'hidden';
  const words = document.createElement('p');
  words.className = 'mb-3 font-semibold';
  words.textContent = 'Confirm you’re not a robot';
  box.append(words, document.createElement('div'));
  document.body.append(box);
  return box;
}

/** A token for one attempt, or undefined when there is none to be had. */
export async function getRobotToken(): Promise<string | undefined> {
  const sitekey = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;
  if (!sitekey) return undefined;
  const box = makeBox();
  let widgetId: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<string | undefined>(done => {
      const wait = (ms: number) => { clearTimeout(timer); timer = setTimeout(() => done(undefined), ms); };
      wait(PATIENCE_MS);
      loadScript().then(() => {
        // Gave up while the script was loading.
        if (!box.isConnected) return;
        widgetId = turnstile()?.render(box.lastElementChild as HTMLElement, {
          sitekey,
          appearance: 'interaction-only',
          retry: 'never',
          theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
          callback: (token: string) => done(token),
          'before-interactive-callback': () => { box.style.visibility = 'visible'; wait(PERSON_MS); },
          'after-interactive-callback': () => wait(PATIENCE_MS),
          'timeout-callback': () => done(undefined),
          'unsupported-callback': () => done(undefined),
          'error-callback': () => { done(undefined); return true; },
        });
        if (!widgetId) done(undefined);
      }).catch(() => done(undefined));
    });
  } finally {
    clearTimeout(timer);
    try { if (widgetId) turnstile()?.remove(widgetId); } catch { /* Already gone. */ }
    box.remove();
  }
}

/** The client, with a token on every call Supabase checks for one. */
export function withRobotCheck<Client extends SupabaseClient>(client: Client): Client {
  const { auth } = client;
  const explained = <Result extends { error: { code?: string; message: string } | null }>(result: Result): Result => {
    if (result.error?.code === 'captcha_failed') result.error.message = REFUSED;
    return result;
  };
  const signUp = auth.signUp.bind(auth);
  const signInWithPassword = auth.signInWithPassword.bind(auth);
  const resetPasswordForEmail = auth.resetPasswordForEmail.bind(auth);
  const resend = auth.resend.bind(auth);

  auth.signUp = async credentials => {
    const captchaToken = await getRobotToken();
    return explained(await signUp({ ...credentials, options: { ...credentials.options, captchaToken } } as typeof credentials));
  };
  auth.signInWithPassword = async credentials => {
    const captchaToken = await getRobotToken();
    return explained(await signInWithPassword({ ...credentials, options: { ...credentials.options, captchaToken } }));
  };
  auth.resetPasswordForEmail = async (email, options) => {
    const captchaToken = await getRobotToken();
    return explained(await resetPasswordForEmail(email, { ...options, captchaToken }));
  };
  auth.resend = async credentials => {
    const captchaToken = await getRobotToken();
    return explained(await resend({ ...credentials, options: { ...credentials.options, captchaToken } } as typeof credentials));
  };
  return client;
}
