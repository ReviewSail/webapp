// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppFeedbackHandler, subjectFor, type AppFeedbackConfig } from '../../supabase/functions/send-app-feedback/handler';

const deps = {
  getUser: vi.fn(),
  callerAccountId: vi.fn(),
  takeAllowance: vi.fn(),
  propertyName: vi.fn(),
  insert: vi.fn(),
  markEmailed: vi.fn(),
  sendEmail: vi.fn(),
  uploadPhoto: vi.fn(),
  newId: vi.fn(),
};
// A real 1×1 PNG, as the app would send it.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PHOTO = `data:image/png;base64,${PNG}`;
const config: AppFeedbackConfig = { to: 'hello@reviewsail.com', appUrl: 'https://app.reviewsail.com/', emailConfigured: true };
const LOCATION = '0b6f3c2e-1d4a-4c1e-9a7b-2f5d8e6a1c90';

const post = (body: unknown, auth: string | null = 'Bearer user-token') => new Request('https://fn.invalid', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: auth } : {}) },
  body: JSON.stringify(body),
});
const note = {
  kind: 'broken',
  message: '  Tapped Send and nothing happened  ',
  expected: ' A confirmation ',
  page: '/guests?filter=today',
  device: 'iPhone · Safari · 390×844',
  version: '0.1.0 (e9510e9)',
  locationId: LOCATION,
};
const run = async (body: unknown = note, cfg = config, auth?: string | null) => {
  const response = await createAppFeedbackHandler(cfg, deps)(post(body, auth === undefined ? 'Bearer user-token' : auth));
  return { status: response.status, body: await response.json() };
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  deps.getUser.mockResolvedValue({ id: 'sister', email: 'sister@example.com' });
  deps.callerAccountId.mockResolvedValue('acct-1');
  deps.takeAllowance.mockResolvedValue({ allowed: true, limit: 20 });
  deps.propertyName.mockResolvedValue('Gransäng');
  deps.insert.mockResolvedValue({ id: 'note-1', created_at: '2026-12-11T21:54:00Z' });
  deps.markEmailed.mockResolvedValue(undefined);
  deps.sendEmail.mockResolvedValue(true);
  deps.uploadPhoto.mockResolvedValue(true);
  deps.newId.mockReturnValue('photo-1');
});

describe('app feedback', () => {
  it('saves the note against the caller, then emails it with a reply-to the sender', async () => {
    const result = await run();
    expect(result).toEqual({ status: 200, body: { success: true, id: 'note-1', emailed: true, photo: false } });
    expect(deps.insert).toHaveBeenCalledWith({
      account_id: 'acct-1',
      user_id: 'sister',
      user_email: 'sister@example.com',
      location_id: LOCATION,
      property_name: 'Gransäng',
      kind: 'broken',
      message: 'Tapped Send and nothing happened',
      expected: 'A confirmation',
      page: '/guests?filter=today',
      device: 'iPhone · Safari · 390×844',
      app_version: '0.1.0 (e9510e9)',
      photo_path: null,
    });
    const email = deps.sendEmail.mock.calls[0][0];
    expect(email.to).toBe('hello@reviewsail.com');
    expect(email.replyTo).toBe('sister@example.com');
    expect(email.subject).toBe('App feedback · Broken: Tapped Send and nothing happened');
    expect(email.html).toContain('https://app.reviewsail.com/guests?filter=today');
    expect(email.html).toContain('https://app.reviewsail.com/app-feedback');
    expect(deps.markEmailed).toHaveBeenCalledWith('note-1');
    expect(email.attachments).toBeUndefined();
    expect(deps.uploadPhoto).not.toHaveBeenCalled();
  });

  it("saves a photo under the account's folder and attaches it to the email", async () => {
    const result = await run({ ...note, photo: PHOTO });
    expect(result.body).toMatchObject({ success: true, photo: true });
    const [path, photo] = deps.uploadPhoto.mock.calls[0];
    expect(path).toBe('acct-1/photo-1.png');
    expect(photo.contentType).toBe('image/png');
    expect(photo.bytes.slice(1, 4)).toEqual(new Uint8Array([80, 78, 71])); // "PNG"
    expect(deps.insert.mock.calls[0][0].photo_path).toBe('acct-1/photo-1.png');
    const email = deps.sendEmail.mock.calls[0][0];
    expect(email.attachments).toEqual([{ filename: 'photo.png', content: PNG }]);
    expect(email.html).toContain('Photo attached');
  });

  it('still saves and emails the words when the photo upload fails', async () => {
    deps.uploadPhoto.mockResolvedValue(false);
    const result = await run({ ...note, photo: PHOTO });
    expect(result.body).toMatchObject({ success: true, photo: false, emailed: true });
    expect(deps.insert.mock.calls[0][0].photo_path).toBeNull();
    expect(deps.sendEmail.mock.calls[0][0].attachments).toBeUndefined();
  });

  it.each([
    ['not an image', 'data:text/html;base64,PGgxPg=='],
    ['not base64', 'data:image/png;base64,<<>>'],
    ['not a data url', 'https://example.com/a.png'],
  ])('refuses a photo that is %s, before saving', async (_, photo) => {
    const result = await run({ ...note, photo });
    expect(result.status).toBe(400);
    expect(result.body.error).toContain('photo');
    expect(deps.uploadPhoto).not.toHaveBeenCalled();
    expect(deps.insert).not.toHaveBeenCalled();
  });

  it('needs someone signed in, with an account', async () => {
    expect((await run(note, config, null)).status).toBe(401);
    deps.getUser.mockResolvedValue(null);
    expect((await run()).status).toBe(401);
    deps.getUser.mockResolvedValue({ id: 'sister', email: null });
    deps.callerAccountId.mockResolvedValue(null);
    expect((await run()).status).toBe(404);
    expect(deps.insert).not.toHaveBeenCalled();
  });

  it.each([
    [{ ...note, kind: 'rant' }, 'Pick what kind'],
    [{ ...note, kind: undefined }, 'Pick what kind'],
    [{ ...note, kind: 'toString' }, 'Pick what kind'],
    [{ ...note, message: '   ' }, 'Write a few words'],
    [{ ...note, message: 'x'.repeat(4001) }, 'under 4,000'],
  ])('refuses a note that is not usable, before saving: %#', async (body, words) => {
    const result = await run(body);
    expect(result.status).toBe(400);
    expect(result.body.error).toContain(words);
    expect(deps.insert).not.toHaveBeenCalled();
  });

  it("drops a property that isn't on the caller's account", async () => {
    deps.propertyName.mockResolvedValue(null);
    await run();
    expect(deps.propertyName).toHaveBeenCalledWith('acct-1', LOCATION);
    expect(deps.insert.mock.calls[0][0]).toMatchObject({ location_id: null, property_name: null });
  });

  it('ignores a property id that is not an id at all', async () => {
    await run({ ...note, locationId: "x' or 1=1" });
    expect(deps.propertyName).not.toHaveBeenCalled();
    expect(deps.insert.mock.calls[0][0]).toMatchObject({ location_id: null });
  });

  it('keeps the note when the email fails, and says it was not emailed', async () => {
    deps.sendEmail.mockResolvedValue(false);
    const result = await run();
    expect(result).toEqual({ status: 200, body: { success: true, id: 'note-1', emailed: false, photo: false } });
    expect(deps.markEmailed).not.toHaveBeenCalled();
  });

  it('saves without emailing when email is not set up', async () => {
    const result = await run(note, { ...config, emailConfigured: false });
    expect(result.body).toMatchObject({ success: true, emailed: false });
    expect(deps.sendEmail).not.toHaveBeenCalled();
  });

  it('answers 500 when the note could not be saved, and sends nothing', async () => {
    deps.insert.mockResolvedValue(null);
    expect((await run()).status).toBe(500);
    expect(deps.sendEmail).not.toHaveBeenCalled();
  });

  it('escapes what was typed before putting it in the email', async () => {
    await run({ ...note, message: '<img src=x onerror=alert(1)>' });
    const { html } = deps.sendEmail.mock.calls[0][0];
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('keeps long subjects short', () => {
    expect(subjectFor('idea', `${'a'.repeat(80)}\nsecond line`)).toBe(`App feedback · Idea: ${'a'.repeat(57)}…`);
  });
});

describe('the daily limit on app feedback', () => {
  it('counts each note against the caller’s own account', async () => {
    await run();
    expect(deps.takeAllowance.mock.calls).toEqual([['acct-1']]);
  });

  it('says so in plain words once it is used up, and keeps and emails nothing', async () => {
    deps.takeAllowance.mockResolvedValue({ allowed: false, limit: 20 });
    expect(await run({ ...note, photo: PHOTO })).toEqual({
      status: 429,
      body: { error: 'That’s 20 notes in 24 hours, the most we can take. Try again tomorrow.', code: 'daily_limit' },
    });
    expect(deps.uploadPhoto).not.toHaveBeenCalled();
    expect(deps.insert).not.toHaveBeenCalled();
    expect(deps.sendEmail).not.toHaveBeenCalled();
  });

  it('says notes are paused when ReviewSail itself is at its limit', async () => {
    deps.takeAllowance.mockResolvedValue({ allowed: false, limit: 20, everyone: true });
    expect(await run()).toEqual({
      status: 429,
      body: { error: 'ReviewSail can’t take more notes today. Try again tomorrow.', code: 'daily_limit' },
    });
    expect(deps.insert).not.toHaveBeenCalled();
  });

  it('isn’t used up by a note that was refused anyway', async () => {
    await run({ ...note, message: ' ' });
    await run({ ...note, photo: 'not a photo' });
    expect(deps.takeAllowance).not.toHaveBeenCalled();
  });
});
