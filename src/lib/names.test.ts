import { describe, expect, it } from 'vitest';
import { businessName, NAME_MAX, personName } from './names';

describe('names', () => {
  it('treats signup’s placeholders as no name', () => {
    expect(personName('New Member')).toBeNull();
    expect(businessName('My Account')).toBeNull();
  });

  it('treats empty and missing names as no name', () => {
    for (const raw of [null, undefined, '', '   ']) {
      expect(personName(raw)).toBeNull();
      expect(businessName(raw)).toBeNull();
    }
  });

  it('returns a real name trimmed', () => {
    expect(personName('  Anna Berg ')).toBe('Anna Berg');
    expect(businessName(' Lakeside Cabins ')).toBe('Lakeside Cabins');
  });

  it('matches the database limit', () => {
    expect(NAME_MAX).toBe(80);
  });
});
