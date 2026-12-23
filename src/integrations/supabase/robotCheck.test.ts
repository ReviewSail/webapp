import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { getRobotToken, withRobotCheck } from './robotCheck';

type Options = Record<string, any>;
const widget = { render: vi.fn(), remove: vi.fn() };
/** Cloudflare's script, once it has loaded, answering as told. */
const cloudflare = (answer: (options: Options) => void) => {
  widget.render.mockImplementation((_box: HTMLElement, options: Options) => { queueMicrotask(() => answer(options)); return 'widget-1'; });
  (window as any).turnstile = widget;
};
const scripts = () => [...document.querySelectorAll<HTMLScriptElement>('script[src*="challenges.cloudflare.com"]')];

beforeEach(() => { vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'site-key'); widget.render.mockReset(); widget.remove.mockReset(); });
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); delete (window as any).turnstile; document.body.innerHTML = ''; scripts().forEach(s => s.remove()); });

describe('getRobotToken', () => {
  it('asks nothing where no site key is set', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', '');
    expect(await getRobotToken()).toBeUndefined();
    expect(scripts()).toEqual([]);
  });
  it('gives a new token for every attempt, and cleans up', async () => {
    let n = 0;
    cloudflare(options => options.callback(`token-${n += 1}`));
    expect(await getRobotToken()).toBe('token-1');
    expect(await getRobotToken()).toBe('token-2');
    expect(widget.render.mock.calls[0][1]).toMatchObject({ sitekey: 'site-key', appearance: 'interaction-only' });
    expect(widget.remove).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[data-robot-check]')).toBeNull();
  });
  it('shows itself only when Cloudflare needs an answer from the person', async () => {
    let options!: Options;
    cloudflare(given => { options = given; });
    const token = getRobotToken();
    await vi.waitFor(() => expect(options).toBeDefined());
    const box = document.querySelector<HTMLElement>('[data-robot-check]')!;
    expect(box).not.toBeVisible();
    options['before-interactive-callback']();
    expect(box).toBeVisible();
    expect(box).toHaveTextContent('Confirm you’re not a robot');
    options.callback('token');
    expect(await token).toBe('token');
  });
  it('stops at once when the fault is ours, as trying again cannot help', async () => {
    cloudflare(options => options['error-callback']('110200'));
    expect(await getRobotToken()).toBeUndefined();
    expect(widget.render).toHaveBeenCalledTimes(1);
  });
  it.each([
    ['fails', (options: Options) => { options['error-callback']('600010'); }],
    ['fails after the person answered', (options: Options) => { options['before-interactive-callback'](); options['after-interactive-callback'](); options['error-callback']('300030'); }],
  ])('shows the check and keeps trying when the quiet one %s', async (_how, first) => {
    const asked: Options[] = [];
    cloudflare(options => { asked.push(options); if (asked.length === 1) first(options); });
    const token = getRobotToken();
    await vi.waitFor(() => expect(asked).toHaveLength(2));
    expect(widget.remove).toHaveBeenCalledTimes(1);
    expect(asked[1]).toMatchObject({ appearance: 'always', retry: 'auto' });
    expect(document.querySelector('[data-robot-check]')).toBeVisible();
    // One more failure is not the end: Cloudflare tries again by itself.
    asked[1]['error-callback']('600010');
    asked[1].callback('token');
    expect(await token).toBe('token');
    expect(document.querySelector('[data-robot-check]')).toBeNull();
  });
  it('shows the check when the quiet one never answers, then carries on without a token', async () => {
    vi.useFakeTimers();
    cloudflare(() => {});
    const token = getRobotToken();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(widget.render).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[data-robot-check]')).toBeVisible();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await token).toBeUndefined();
    expect(document.querySelector('[data-robot-check]')).toBeNull();
  });
  it('carries on when the script is blocked, and tries it again next time', async () => {
    const token = getRobotToken();
    scripts()[0].dispatchEvent(new Event('error'));
    expect(await token).toBeUndefined();
    expect(scripts()).toEqual([]);
    const again = getRobotToken();
    expect(scripts()).toHaveLength(1);
    cloudflare(options => options.callback('token'));
    scripts()[0].dispatchEvent(new Event('load'));
    expect(await again).toBe('token');
  });
});

describe('withRobotCheck', () => {
  const sent: { url: string; body: any }[] = [];
  let reply: () => Response;
  // The real client, so this fails if an upgrade stops passing the token on.
  const client = () => withRobotCheck(createClient('https://db.invalid', 'anon-key', {
    auth: { persistSession: false, autoRefreshToken: false, storageKey: crypto.randomUUID() },
    global: { fetch: (async (url: string, init: RequestInit) => { sent.push({ url: String(url), body: JSON.parse(String(init.body)) }); return reply(); }) as typeof fetch },
  }));
  beforeEach(() => {
    sent.length = 0;
    reply = () => new Response(JSON.stringify({ id: 'me', email: 'a@example.com' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  const calls: [string, (c: ReturnType<typeof client>) => Promise<{ error: any }>][] = [
    ['/signup', c => c.auth.signUp({ email: 'a@example.com', password: 'password-1', options: { emailRedirectTo: 'https://app.invalid/login' } })],
    ['/token?grant_type=password', c => c.auth.signInWithPassword({ email: 'a@example.com', password: 'password-1' })],
    ['/recover', c => c.auth.resetPasswordForEmail('a@example.com', { redirectTo: 'https://app.invalid/reset-password' })],
    ['/resend', c => c.auth.resend({ type: 'signup', email: 'a@example.com', options: { emailRedirectTo: 'https://app.invalid/login' } })],
  ];
  it.each(calls)('sends a token with %s', async (path, call) => {
    cloudflare(options => options.callback('token'));
    await call(client());
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toContain(`/auth/v1${path}`);
    expect(sent[0].body.gotrue_meta_security).toEqual({ captcha_token: 'token' });
    if (path !== '/token?grant_type=password') expect(sent[0].url).toContain(encodeURIComponent('https://app.invalid/'));
  });
  it.each(calls)('still sends %s without one, and explains a refusal', async (_path, call) => {
    cloudflare(options => options['error-callback']('110200'));
    reply = () => new Response(JSON.stringify({ code: 400, error_code: 'captcha_failed', msg: 'captcha protection: request disallowed (no captcha_token found)' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } });
    const { error } = await call(client());
    expect(sent).toHaveLength(1);
    expect(error.code).toBe('captcha_failed');
    expect(error.message).toBe('We couldn’t check that you’re not a robot. Turn off ad blockers and privacy extensions for this page, or try another browser. (Code: 110200)');
  });
  it('says so when the check itself was blocked', async () => {
    reply = () => new Response(JSON.stringify({ code: 400, error_code: 'captcha_failed', msg: 'no captcha_token found' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    const result = client().auth.signUp({ email: 'a@example.com', password: 'password-1' });
    await vi.waitFor(() => expect(scripts()).toHaveLength(1));
    scripts()[0].dispatchEvent(new Event('error'));
    expect((await result).error?.message).toContain('(Code: blocked)');
  });
  it('leaves every other error as it was', async () => {
    cloudflare(options => options.callback('token'));
    reply = () => new Response(JSON.stringify({ code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    const { error } = await client().auth.signInWithPassword({ email: 'a@example.com', password: 'x' });
    expect(error).toMatchObject({ code: 'invalid_credentials', message: 'Invalid login credentials' });
  });
});
