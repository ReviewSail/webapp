import { describe, expect, it } from 'vitest';
import { buildFeedbackPayload, canSendFeedback, describeDevice, pageName } from './appFeedback';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const MAC_CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

describe('describeDevice', () => {
  it.each([
    [IPHONE, 390, 844, 'iPhone · Safari · 390×844'],
    [MAC_CHROME, 1440, 900, 'Mac · Chrome · 1440×900'],
    [ANDROID, 412, 915, 'Android phone · Chrome · 412×915'],
  ])('names the device and browser: %#', (ua, w, h, expected) => {
    expect(describeDevice(ua, w, h)).toBe(expected);
  });
});

describe('the form', () => {
  it('needs a kind and a few words', () => {
    expect(canSendFeedback(null, 'hi')).toBe(false);
    expect(canSendFeedback('idea', '   ')).toBe(false);
    expect(canSendFeedback('idea', 'hi')).toBe(true);
  });

  it('only sends "what did you expect" with a problem', () => {
    const base = { message: ' Hard to find ', expected: ' Here ', page: '/guests', device: 'Mac', version: '0.1.0', locationId: 'loc-1' };
    expect(buildFeedbackPayload({ ...base, kind: 'confusing' })).toEqual({
      kind: 'confusing', message: 'Hard to find', expected: 'Here', page: '/guests', device: 'Mac', version: '0.1.0', locationId: 'loc-1',
    });
    // Typed under "Broken", then switched to "Idea": the hidden box stays out.
    expect(buildFeedbackPayload({ ...base, kind: 'idea', locationId: null })).toEqual({
      kind: 'idea', message: 'Hard to find', page: '/guests', device: 'Mac', version: '0.1.0',
    });
    expect(buildFeedbackPayload({ ...base, kind: 'idea', photo: 'data:image/jpeg;base64,AA==' }).photo).toBe('data:image/jpeg;base64,AA==');
    expect(buildFeedbackPayload({ ...base, kind: 'idea', photo: null })).not.toHaveProperty('photo');
  });

  it('names pages the way the sidebar does', () => {
    expect(pageName('/dashboard')).toBe('Overview');
    expect(pageName('/inbox/')).toBe('Guest feedback');
    expect(pageName('/somewhere-new')).toBe('/somewhere-new');
  });
});
