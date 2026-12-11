import { describe, expect, it } from 'vitest';
import { bookingSitesKey, readBookingSites, takesSite, toggleSite } from './bookingSites';

describe('where a property’s guests book', () => {
  it('reads the saved list in a fixed order, and nothing as not answered', () => {
    expect(readBookingSites(['direct', 'booking_com'])).toEqual(['booking_com', 'direct']);
    expect(readBookingSites(['airbnb', 'somewhere'])).toEqual(['airbnb']);
    for (const unanswered of [null, undefined, [], ['somewhere'], 'airbnb']) expect(readBookingSites(unanswered)).toBeNull();
  });
  it('shows everything until the host says, then only what they ticked', () => {
    expect(takesSite(null, 'airbnb')).toBe(true);
    expect(takesSite([], 'booking_com')).toBe(true);
    expect(takesSite(['booking_com'], 'booking_com')).toBe(true);
    expect(takesSite(['booking_com'], 'airbnb')).toBe(false);
  });
  it('ticks and unticks, and unticking the last one means not answered', () => {
    expect(toggleSite(null, 'direct', true)).toEqual(['direct']);
    expect(toggleSite(['direct'], 'booking_com', true)).toEqual(['booking_com', 'direct']);
    expect(toggleSite(['booking_com', 'direct'], 'booking_com', false)).toEqual(['direct']);
    expect(toggleSite(['direct'], 'direct', false)).toBeNull();
  });
  it('compares answers regardless of order', () => {
    expect(bookingSitesKey(['direct', 'airbnb'])).toBe(bookingSitesKey(['airbnb', 'direct']));
    expect(bookingSitesKey(null)).toBe('');
    expect(bookingSitesKey([])).toBe('');
  });
});
