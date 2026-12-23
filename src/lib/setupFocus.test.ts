import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { clearSetupReady, deferSetup, isFirstSetup, markSetupReady, onSaveSetup, propertyLabel, saveSetupSoFar, setupDeferred, useSetupReady } from './setupFocus';

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); clearSetupReady(); });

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

describe('saveSetupSoFar', () => {
  it('asks the open setup to save, and nothing once it has closed', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const stop = onSaveSetup(save);
    await saveSetupSoFar();
    expect(save).toHaveBeenCalledTimes(1);
    stop();
    await saveSetupSoFar();
    expect(save).toHaveBeenCalledTimes(1);
  });
  it('passes a failed save on', async () => {
    const stop = onSaveSetup(async () => { throw new Error('offline'); });
    await expect(saveSetupSoFar()).rejects.toThrow('offline');
    stop();
  });
});

describe('useSetupReady', () => {
  it('is on for the property that just finished, through a reload, until it is left', () => {
    const { result, unmount } = renderHook(() => useSetupReady('a'));
    expect(result.current).toBe(false);
    act(() => markSetupReady('a'));
    expect(result.current).toBe(true);
    expect(renderHook(() => useSetupReady('b')).result.current).toBe(false);
    unmount();
    expect(renderHook(() => useSetupReady('a')).result.current).toBe(true);
    act(() => clearSetupReady());
    expect(renderHook(() => useSetupReady('a')).result.current).toBe(false);
  });
});

describe('propertyLabel', () => {
  it('shows the name every property starts with as "New property"', () => {
    expect(propertyLabel('Main Location')).toBe('New property');
    expect(propertyLabel('Gransäng Loft House')).toBe('Gransäng Loft House');
  });
});
