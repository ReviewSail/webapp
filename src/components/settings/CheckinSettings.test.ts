import { describe, expect, it } from 'vitest';
import { checkinSummary, previewStay } from './CheckinSettings';

const at = (day: string, time: string, question: string) => ({ day, time, question });

describe('property schedule preview', () => {
  it('shows Friday evening and Saturday noon for a weekend stay', () => {
    expect(previewStay('both', '16:00', 2, 2, 10)).toEqual([
      at('Friday', '6:00 PM', 'arrival'),
      at('Saturday', '12:00 PM', 'first_night'),
    ]);
  });
  it('coalesces late arrivals and excludes departure day', () => {
    expect(previewStay('both', '23:30', 2, 2, 10)).toEqual([at('Saturday', '9:00 AM', 'arrival')]);
    expect(previewStay('both', '23:30', 1, 2, 10)).toEqual([]);
    expect(previewStay('day2', '16:00', 1, 2, 10)).toEqual([]);
  });
  it('checks the actual hourly run against local quiet hours', () => {
    expect(previewStay('arrival', '17:20', 2, 2, 10, 'UTC')[0]).toEqual(at('Saturday', '9:00 AM', 'arrival'));
    expect(previewStay('arrival', '17:20', 2, 2, 10, 'Asia/Kolkata')[0]).toEqual(at('Friday', '7:20 PM', 'arrival'));
  });
  it('keeps legacy schedules and quiet hours', () => {
    expect(previewStay('legacy', '16:00', 2, 2, 10)).toEqual([at('Saturday', '10:00 AM', 'general')]);
    expect(previewStay('legacy', '16:00', 3, 3, 10)).toEqual([at('Sunday', '10:00 AM', 'general')]);
    expect(previewStay('legacy', '16:00', 1, 2, 10)).toEqual([]);
    expect(previewStay('arrival', '05:30', 1, 2, 10)).toEqual([at('Friday', '9:00 AM', 'arrival')]);
  });
});

describe('check-in summary', () => {
  it('names the check-ins the chosen schedule sends', () => {
    expect(checkinSummary('both', '16:00', 'Europe/Stockholm')).toBe('Two check-ins: arrival day and the next day');
    expect(checkinSummary('arrival', '16:00', 'Europe/Stockholm')).toBe('A check-in on arrival day');
    expect(checkinSummary('day2', '16:00', 'Europe/Stockholm')).toBe('A check-in the day after arrival');
    expect(checkinSummary('legacy', '16:00', 'Europe/Stockholm')).toBe('A check-in');
  });
  it('says a late arrival gets one check-in the next morning', () => {
    expect(checkinSummary('both', '19:00', 'Europe/Stockholm')).toBe('One check-in, the morning after arrival');
    expect(checkinSummary('arrival', '19:00', 'Europe/Stockholm')).toBe('A check-in, the morning after arrival');
    expect(checkinSummary('day2', '19:00', 'Europe/Stockholm')).toBe('A check-in the day after arrival');
  });
});
