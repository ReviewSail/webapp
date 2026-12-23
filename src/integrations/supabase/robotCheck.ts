import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * The robot check (Cloudflare Turnstile) on every call that sends a password or
 * asks for a reset or confirmation email. Supabase checks the token on its side once "Captcha
 * protection" is on there; this only fetches it. It is off where
 * VITE_TURNSTILE_SITE_KEY is not set.
 *
 * It asks quietly first. Privacy extensions and strict browsers can fail that,
 * so it is then shown on the page and keeps trying. When there is still no
 * token the call goes out without one, so it is always the server that decides,
 * never a blocked script.
 */

type Turnstile = {
  render(container: HTMLElement, options: Record<string, unknown>): string | undefined;
  remove(widgetId: string): void;
};

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
/** How long the quiet check may take before it is shown. */
const PATIENCE_MS = 10_000;
/** How long the shown one may keep trying; then the call goes out without a token. */
const SHOWN_MS = 30_000;
/** Longer once the person has been asked to do something. */
const PERSON_MS = 120_000;
const REFUSED = 'We couldn’t check that you’re not a robot. Turn off ad blockers and privacy extensions for this page, or try another browser.';
/** Cloudflare's codes for a wrong key, web address or clock: trying again can't help. */
const FINAL = new Set(['110100', '110110', '110200', '200100', '400020', '400021', '400070']);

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

/** The answer to one attempt: a token, or why there is none (Cloudflare's code where it gave one). */
type Answer = { token?: string; why?: string };

async function checkRobot(): Promise<Answer> {
  const sitekey = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;
  if (!sitekey) return {};
  const box = makeBox();
  let widgetId: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    try { if (widgetId) turnstile()?.remove(widgetId); } catch { /* Already gone. */ }
    widgetId = undefined;
  };
  try {
    return await new Promise<Answer>(done => {
      let why = 'no answer';
      const wait = (ms: number, then: () => void) => { clearTimeout(timer); timer = setTimeout(then, ms); };
      const giveUp = () => done({ why });
      const ask = (shown: boolean) => {
        clear();
        if (shown) box.style.visibility = 'visible';
        const patience = shown ? SHOWN_MS : PATIENCE_MS;
        const next = shown ? giveUp : () => ask(true);
        wait(patience, next);
        widgetId = turnstile()?.render(box.lastElementChild as HTMLElement, {
          sitekey,
          appearance: shown ? 'always' : 'interaction-only',
          retry: shown ? 'auto' : 'never',
          'retry-interval': 3000,
          theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
          callback: (token: string) => done({ token }),
          'before-interactive-callback': () => { box.style.visibility = 'visible'; wait(PERSON_MS, giveUp); },
          'after-interactive-callback': () => wait(patience, next),
          'timeout-callback': () => { why = 'timeout'; giveUp(); },
          'unsupported-callback': () => { why = 'unsupported browser'; giveUp(); },
          'error-callback': (code: unknown) => {
            why = String(code ?? 'unknown');
            if (FINAL.has(why)) giveUp();
            else if (!shown) ask(true);
            return true;
          },
        });
        if (!widgetId) giveUp();
      };
      wait(PATIENCE_MS, giveUp);
      loadScript().then(() => {
        // Unless it gave up while the script was loading.
        if (box.isConnected) ask(false);
      }).catch(() => { why = 'blocked'; giveUp(); });
    });
  } finally {
    clearTimeout(timer);
    clear();
    box.remove();
  }
}

/** A token for one attempt, or undefined when there is none to be had. */
export const getRobotToken = async (): Promise<string | undefined> => (await checkRobot()).token;

/** The client, with a token on every call Supabase checks for one. */
export function withRobotCheck<Client extends SupabaseClient>(client: Client): Client {
  const { auth } = client;
  const explained = <Result extends { error: { code?: string; message: string } | null }>(result: Result, why?: string): Result => {
    if (result.error?.code === 'captcha_failed') result.error.message = why ? `${REFUSED} (Code: ${why})` : REFUSED;
    return result;
  };
  const signUp = auth.signUp.bind(auth);
  const signInWithPassword = auth.signInWithPassword.bind(auth);
  const resetPasswordForEmail = auth.resetPasswordForEmail.bind(auth);
  const resend = auth.resend.bind(auth);

  auth.signUp = async credentials => {
    const { token: captchaToken, why } = await checkRobot();
    return explained(await signUp({ ...credentials, options: { ...credentials.options, captchaToken } } as typeof credentials), why);
  };
  auth.signInWithPassword = async credentials => {
    const { token: captchaToken, why } = await checkRobot();
    return explained(await signInWithPassword({ ...credentials, options: { ...credentials.options, captchaToken } }), why);
  };
  auth.resetPasswordForEmail = async (email, options) => {
    const { token: captchaToken, why } = await checkRobot();
    return explained(await resetPasswordForEmail(email, { ...options, captchaToken }), why);
  };
  auth.resend = async credentials => {
    const { token: captchaToken, why } = await checkRobot();
    return explained(await resend({ ...credentials, options: { ...credentials.options, captchaToken } } as typeof credentials), why);
  };
  return client;
}
