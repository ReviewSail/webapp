import { beforeEach, describe, expect, it } from 'vitest';
import { deferSetup, isFirstSetup, propertyLabel, setupDeferred } from './setupFocus';

beforeEach(() => localStorage.clear());

describe('isFirstSetup', () => {
  it('is true only while no property in the account has finished setup', () => {
    expect(isFirstSetup([{ onboardingComplete: false }])).toBe(true);
    expect(isFirstSetup([{ onboardingComplete: false }, { onboardingComplete: true }])).toBe(false);
    expect(isFirstSetup([])).toBe(false);
  });
});

describe('setupDeferred', () => {
  it('remembers "Finish later" for one property in this browser', () => {
    expect(setupDeferred('a')).toBe(false);
    deferSetup('a');
    expect(setupDeferred('a')).toBe(true);
    expect(setupDeferred('b')).toBe(false);
  });
});

describe('propertyLabel', () => {
  it('shows the name every property starts with as "New property"', () => {
    expect(propertyLabel('Main Location')).toBe('New property');
    expect(propertyLabel('Gransäng Loft House')).toBe('Gransäng Loft House');
  });
});
