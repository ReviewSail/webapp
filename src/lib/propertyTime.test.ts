import { describe, expect, it } from 'vitest';
import { COUNTRIES, choiceFor, countryOfZone, differenceFromYou, localTime, zoneChoices } from './propertyTime';

const december = new Date('2026-12-10T19:40:00Z');

describe('countryOfZone', () => {
  it('finds the country a saved zone belongs to, under any of its names', () => {
    expect(countryOfZone('Europe/Stockholm')).toBe('SE');
    expect(countryOfZone('US/Eastern')).toBe('US');
    expect(countryOfZone('Europe/Kyiv')).toBe('UA');
    expect(countryOfZone('Asia/Kolkata')).toBe('IN');
  });
  it('has no country for UTC or a zone it cannot read', () => {
    expect(countryOfZone('UTC')).toBeNull();
    expect(countryOfZone('Not/A_Zone')).toBeNull();
    expect(countryOfZone('')).toBeNull();
  });
});

describe('zoneChoices', () => {
  it('needs no second question for a country with one time zone', () => {
    expect(zoneChoices('SE', december).map(choice => choice.zone)).toEqual(['Europe/Stockholm']);
    // Büsingen keeps German time, so Germany is one choice too.
    expect(zoneChoices('DE', december).map(choice => choice.zone)).toEqual(['Europe/Berlin']);
  });
  it('offers each different clock in a country once', () => {
    expect(zoneChoices('ES', december).map(choice => choice.zone)).toEqual(['Europe/Madrid', 'Atlantic/Canary']);
    expect(zoneChoices('US', december).map(choice => choice.zone)).toEqual([
      'America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix',
      'America/Los_Angeles', 'America/Anchorage', 'America/Adak', 'Pacific/Honolulu',
    ]);
  });
  it('names each choice by its time and the places on it', () => {
    const [eastern] = zoneChoices('US', december);
    expect(eastern.label).toBe('Eastern Time (New York, Miami, Atlanta)');
    expect(zoneChoices('AU', december).some(choice => /Sydney/.test(choice.label))).toBe(true);
  });
  it('names the big cities a host knows, not the time zone database’s small towns', () => {
    const us = zoneChoices('US', december).map(choice => choice.label);
    expect(us).toContain('Central Time (Chicago, Dallas, Houston)');
    expect(us.join(' ')).not.toMatch(/Tell City|Knox|Louisville|Menominee/);
    expect(zoneChoices('ES', december)[1].label).toBe('Western European Time (Canary Islands)');
    expect(zoneChoices('BR', december).map(choice => choice.label)).toContain('Brasilia Standard Time (São Paulo, Rio de Janeiro, Brasília)');
  });
});

describe('choiceFor', () => {
  it('matches a saved zone to the choice with the same clock', () => {
    expect(choiceFor('US/Eastern', 'US', december)).toBe('America/New_York');
    expect(choiceFor('America/Indiana/Indianapolis', 'US', december)).toBe('America/New_York');
    expect(choiceFor('Africa/Ceuta', 'ES', december)).toBe('Europe/Madrid');
  });
  it('matches nothing from another country', () => {
    expect(choiceFor('Europe/Stockholm', 'US', december)).toBeNull();
    expect(choiceFor('UTC', 'US', december)).toBeNull();
  });
});

it('tells the time at the property', () => {
  expect(localTime('Europe/Stockholm', december)).toBe('8:40 PM');
  expect(localTime('America/New_York', december)).toBe('2:40 PM');
});

describe('differenceFromYou', () => {
  it('says how far the property is ahead of or behind the host', () => {
    expect(differenceFromYou('Europe/Stockholm', 'America/New_York', december)).toBe('6 hours ahead of you');
    expect(differenceFromYou('America/New_York', 'Europe/Stockholm', december)).toBe('6 hours behind you');
    expect(differenceFromYou('Europe/Stockholm', 'Europe/London', december)).toBe('1 hour ahead of you');
    expect(differenceFromYou('Asia/Kolkata', 'Europe/London', december)).toBe('5 hours 30 minutes ahead of you');
  });
  it('says nothing when the host is on the property’s clock', () => {
    expect(differenceFromYou('Europe/Stockholm', 'Europe/Stockholm', december)).toBeNull();
    expect(differenceFromYou('Europe/Stockholm', 'Europe/Berlin', december)).toBeNull();
  });
});

it('lists countries by name', () => {
  expect(COUNTRIES).toContainEqual({ code: 'SE', name: 'Sweden' });
  const names = COUNTRIES.map(country => country.name);
  expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
});

it('leads every country’s choices back to that country', () => {
  const strays = COUNTRIES.flatMap(({ code }) => zoneChoices(code, december)
    .filter(choice => countryOfZone(choice.zone) !== code || choiceFor(choice.zone, code, december) !== choice.zone)
    .map(choice => `${code} ${choice.zone} -> ${countryOfZone(choice.zone)}`));
  expect(strays).toEqual([]);
});
