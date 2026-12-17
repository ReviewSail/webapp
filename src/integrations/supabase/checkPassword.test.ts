import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  createClient: vi.fn(),
  signInWithPassword: vi.fn(),
  signOut: vi.fn(),
  checked: [] as object[],
}));

vi.mock('@supabase/supabase-js', () => ({ createClient: mock.createClient }));
vi.mock('./robotCheck', () => ({ withRobotCheck: (client: object) => { mock.checked.push(client); return client; } }));
vi.mock('./config', () => ({ getSupabaseConfig: () => ({ url: 'https://db.invalid', key: 'anon-key' }) }));

import { checkPassword } from './checkPassword';

beforeEach(() => {
  mock.signInWithPassword.mockReset().mockResolvedValue({ data: { user: { id: 'me' }, session: {} }, error: null });
  mock.checked.length = 0;
  mock.signOut.mockReset().mockResolvedValue({ error: null });
  mock.createClient.mockReset().mockReturnValue({ auth: { signInWithPassword: mock.signInWithPassword, signOut: mock.signOut } });
});

describe('checkPassword', () => {
  it('signs in on a separate client that never stores or refreshes a session', async () => {
    expect(await checkPassword('host@example.com', 'right', 'me')).toBe('ok');
    const [url, key, options] = mock.createClient.mock.calls[0];
    expect([url, key]).toEqual(['https://db.invalid', 'anon-key']);
    expect(options.auth).toMatchObject({ persistSession: false, autoRefreshToken: false, detectSessionInUrl: false });
    expect(options.auth.storageKey).not.toBe(undefined);
    expect(mock.signInWithPassword).toHaveBeenCalledWith({ email: 'host@example.com', password: 'right' });
  });

  it('passes the robot check like any other sign-in', async () => {
    await checkPassword('host@example.com', 'right', 'me');
    expect(mock.checked).toContain(mock.createClient.mock.results[0].value);
  });

  it('ends only the session it just made', async () => {
    await checkPassword('host@example.com', 'right', 'me');
    expect(mock.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('says "wrong" for a wrong password', async () => {
    mock.signInWithPassword.mockResolvedValue({ data: { user: null, session: null }, error: { code: 'invalid_credentials', status: 400 } });
    expect(await checkPassword('host@example.com', 'nope', 'me')).toBe('wrong');
    expect(mock.signOut).not.toHaveBeenCalled();
  });

  it('says "failed" when the check itself fails, or signs in someone else', async () => {
    mock.signInWithPassword.mockResolvedValue({ data: { user: null, session: null }, error: { code: 'over_request_rate_limit', status: 429 } });
    expect(await checkPassword('host@example.com', 'x', 'me')).toBe('failed');
    mock.signInWithPassword.mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await checkPassword('host@example.com', 'x', 'me')).toBe('failed');
    mock.signInWithPassword.mockResolvedValue({ data: { user: { id: 'someone-else' }, session: {} }, error: null });
    expect(await checkPassword('host@example.com', 'x', 'me')).toBe('failed');
  });

  it('still says "ok" if ending the throwaway session fails', async () => {
    mock.signOut.mockRejectedValue(new Error('offline'));
    expect(await checkPassword('host@example.com', 'right', 'me')).toBe('ok');
  });
});
