import { COUNTRY_ZONES } from './countryZoneData';

/**
 * A property's clock comes from where the property is, never from the device
 * the host happens to use. Setup used to fill in the host's own zone, so a
 * host in New York setting up a cabin in Sweden got New York time, and every
 * message went out six hours off. Hosts now pick the country (and, in the few
 * countries with several clocks, which part), and the zone follows from that.
 */

const regionNames = (() => {
  try { return new Intl.DisplayNames(['en'], { type: 'region' }); } catch { return null; }
})();

/** The zone as this browser names it ("Europe/Kyiv" can come back "Europe/Kiev"), or null if unreadable. */
function browserName(zone: string): string | null {
  if (!zone) return null;
  try { return new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone; } catch { return null; }
}

/** Every country with a zone this browser can read, by name. */
export const COUNTRIES: { code: string; name: string }[] = Object.keys(COUNTRY_ZONES)
  .filter(code => COUNTRY_ZONES[code].some(zone => browserName(zone)))
  .map(code => ({ code, name: regionNames?.of(code) || code }))
  .sort((a, b) => a.name.localeCompare(b.name));

export const countryName = (code: string): string => regionNames?.of(code) || code;

let zoneCountry: Map<string, string> | null = null;
/** The country a zone belongs to, under any of its names; null for UTC and unknown zones. */
export function countryOfZone(zone: string): string | null {
  const name = browserName(zone);
  if (!name) return null;
  if (!zoneCountry) {
    zoneCountry = new Map();
    for (const [code, zones] of Object.entries(COUNTRY_ZONES)) {
      for (const each of zones) {
        const known = browserName(each);
        if (known && !zoneCountry.has(known)) zoneCountry.set(known, code);
      }
    }
  }
  return zoneCountry.get(name) ?? null;
}

/** Minutes ahead of UTC on the zone's clock at the given moment. */
export function utcOffset(zone: string, at: Date): number {
  const text = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
    .formatToParts(at).find(part => part.type === 'timeZoneName')?.value ?? 'GMT';
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(text);
  return match ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) : 0;
}

/** Two zones keep the same clock if they agree in winter and in summer. */
function clockOf(zone: string, at: Date): string {
  const year = at.getUTCFullYear();
  return `${utcOffset(zone, new Date(Date.UTC(year, 0, 15, 12)))}|${utcOffset(zone, new Date(Date.UTC(year, 6, 15, 12)))}`;
}

const city = (zone: string) => zone.split('/').pop()!.replace(/_/g, ' ');

function genericName(zone: string, at: Date): string {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longGeneric' })
      .formatToParts(at).find(part => part.type === 'timeZoneName')?.value || city(zone);
  } catch { return city(zone); }
}

export type ZoneChoice = { zone: string; label: string };

/**
 * How hosts know a clock: by its big cities. The time zone database names a
 * zone after whichever town settled its history, so US Central time came out
 * as "Chicago, Tell City, Knox". Keyed by any zone in the clock's group.
 */
const KNOWN_PLACES: Record<string, string> = {
  'America/New_York': 'New York, Miami, Atlanta',
  'America/Chicago': 'Chicago, Dallas, Houston',
  'America/Denver': 'Denver, Salt Lake City, Boise',
  'America/Los_Angeles': 'Los Angeles, San Francisco, Seattle',
  'America/Anchorage': 'Anchorage, Juneau',
  'America/Adak': 'Aleutian Islands',
  'America/St_Johns': 'St. John’s',
  'America/Halifax': 'Halifax, Moncton',
  'America/Toronto': 'Toronto, Ottawa, Montreal',
  'America/Winnipeg': 'Winnipeg',
  'America/Regina': 'Regina, Saskatoon',
  'America/Edmonton': 'Calgary, Edmonton',
  'America/Vancouver': 'Vancouver, Victoria',
  'America/Mexico_City': 'Mexico City, Guadalajara, Monterrey',
  'America/Cancun': 'Cancún, Tulum',
  'America/Sao_Paulo': 'São Paulo, Rio de Janeiro, Brasília',
  'America/Manaus': 'Manaus, Cuiabá, Campo Grande',
  'Australia/Sydney': 'Sydney, Melbourne, Canberra, Hobart',
  'Australia/Brisbane': 'Brisbane, Gold Coast',
  'Australia/Adelaide': 'Adelaide',
  'Europe/Madrid': 'Madrid, Barcelona',
  'Atlantic/Canary': 'Canary Islands',
  'Europe/Lisbon': 'Lisbon, Porto, Madeira',
};

/**
 * The different clocks in a country, each once, in the database's order (its
 * main zone first). A country with one entry needs no second question.
 */
export function zoneChoices(country: string, at: Date = new Date()): ZoneChoice[] {
  const groups = new Map<string, string[]>();
  for (const zone of COUNTRY_ZONES[country] ?? []) {
    if (!browserName(zone)) continue;
    const clock = clockOf(zone, at);
    groups.set(clock, [...(groups.get(clock) ?? []), zone]);
  }
  return [...groups.values()].map(zones => {
    const known = zones.map(zone => KNOWN_PLACES[zone]).find(Boolean);
    const places = zones.map(city);
    const named = known ?? places.slice(0, 3).join(', ') + (places.length > 3 ? ' and other places' : '');
    return { zone: zones[0], label: `${genericName(zones[0], at)} (${named})` };
  });
}

/** Whether the zone is one of the country's, under any of its names. */
export function zoneIsIn(zone: string, country: string): boolean {
  const name = browserName(zone);
  return !!name && (COUNTRY_ZONES[country] ?? []).some(each => browserName(each) === name);
}

/** Which of a country's choices a saved zone keeps the clock of, or null. */
export function choiceFor(zone: string, country: string, at: Date = new Date()): string | null {
  if (!zoneIsIn(zone, country)) return null;
  const clock = clockOf(zone, at);
  return zoneChoices(country, at).find(choice => clockOf(choice.zone, at) === clock)?.zone ?? null;
}

/** The place a zone is named after, as the time zone database spells it ("US/Eastern" → "New York"). */
export function placeName(zone: string): string {
  if (Object.values(COUNTRY_ZONES).some(zones => zones.includes(zone))) return city(zone);
  return city(browserName(zone) ?? zone);
}

/** "8:40 PM" on the zone's clock. */
export function localTime(zone: string, at: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(at);
  } catch { return ''; }
}

/** "6 hours ahead of you", or null when the host's device keeps the property's time. */
export function differenceFromYou(propertyZone: string, deviceZone: string, at: Date = new Date()): string | null {
  let minutes: number;
  try { minutes = utcOffset(propertyZone, at) - utcOffset(deviceZone, at); } catch { return null; }
  if (!minutes) return null;
  const size = Math.abs(minutes);
  const hours = Math.floor(size / 60);
  const rest = size % 60;
  const parts = [hours ? `${hours} hour${hours === 1 ? '' : 's'}` : '', rest ? `${rest} minutes` : ''].filter(Boolean);
  return `${parts.join(' ')} ${minutes > 0 ? 'ahead of' : 'behind'} you`;
}
