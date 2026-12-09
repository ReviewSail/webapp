import { expect, it } from 'vitest';
import { unknownCheckinPlaceholders } from './checkinWording';

it('accepts the three placeholders the check-in fills in', () => {
  expect(unknownCheckinPlaceholders('Hi {firstName}! {question} Welcome to {locationName}.')).toEqual([]);
});

it('names any other placeholder, which guests would otherwise see in braces', () => {
  expect(unknownCheckinPlaceholders('Hi {firstName} {lastName}, review us: {reviewLink} {lastName}')).toEqual(['{lastName}', '{reviewLink}']);
});
