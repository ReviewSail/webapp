import { describe, expect, it } from 'vitest';
import { propertyToday, setupTimezone } from './timezones';

describe('setupTimezone', () => {
  it('uses the host’s own zone while the property still has the UTC it was created with', () => {
    expect(setupTimezone('UTC', 'Europe/Stockholm')).toBe('Europe/Stockholm');
    expect(setupTimezone('', 'Europe/Stockholm')).toBe('Europe/Stockholm');
    expect(setupTimezone(undefined, 'Europe/Stockholm')).toBe('Europe/Stockholm');
  });
  it('keeps a zone the host already chose', () => {
    expect(setupTimezone('America/Los_Angeles', 'Europe/Stockholm')).toBe('America/Los_Angeles');
  });
});

describe('propertyToday', () => {
  it('is the property’s calendar day, stored as midnight UTC like every other stay', () => {
    // 20:00 in New York is already the next day in UTC.
    expect(propertyToday('America/New_York', new Date('2026-12-10T01:00:00Z'))).toBe('2026-12-09T00:00:00.000Z');
    // 00:30 in Stockholm is still the day before in UTC.
    expect(propertyToday('Europe/Stockholm', new Date('2026-12-09T23:30:00Z'))).toBe('2026-12-10T00:00:00.000Z');
  });
  it('falls back to the UTC day for a zone it cannot read', () => {
    expect(propertyToday('Not/AZone', new Date('2026-12-10T01:00:00Z'))).toBe('2026-12-10T00:00:00.000Z');
  });
});
