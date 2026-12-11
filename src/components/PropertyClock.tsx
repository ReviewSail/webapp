import { useEffect, useState } from 'react';
import { browserTimezone } from '../lib/timezones';
import { countryOfZone, differenceFromYou, localTime, placeName } from '../lib/propertyTime';

/** The current time, updated as each minute turns. */
function useMinute(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const untilNextMinute = () => 60_000 - (Date.now() % 60_000);
    const tick = () => {
      setNow(new Date());
      timer = setTimeout(tick, untilNextMinute());
    };
    timer = setTimeout(tick, untilNextMinute());
    return () => clearTimeout(timer);
  }, []);
  return now;
}

/**
 * The time at the property, under its name in the top bar, so a host who is
 * travelling sees at a glance what "10:00" in their settings means for them.
 * It sits inside the property menu's button, so it is text only: the menu's
 * "Property settings" is the way to fix a missing country.
 */
export function PropertyClock({ timezone, deviceZone = browserTimezone() }: { timezone: string; deviceZone?: string }) {
  const now = useMinute();
  if (!countryOfZone(timezone)) {
    return <span className="block truncate text-xs font-medium text-caution">Set where the property is</span>;
  }
  const difference = differenceFromYou(timezone, deviceZone, now);
  // A phone's top bar fits "6 hours ahead" but not "6 hours ahead of you".
  const [, gap, toYou] = /^(.*?)((?: of)? you)$/.exec(difference ?? '') ?? [];
  return (
    <span className="block truncate text-xs text-ink-muted tnum">
      <span>{localTime(timezone, now)} in {placeName(timezone)}</span>
      {gap && <> · <span>{gap}</span><span className="max-sm:hidden">{toYou}</span></>}
    </span>
  );
}
