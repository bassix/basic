/**
 * The instant of a local clock time in a named time zone as ISO 8601 with a UTC offset, or null when the time does not
 * exist there (a daylight-saving gap) or the input is not a datetime-local value. Campaigns are scheduled in the site
 * time zone (R-30-33), not in the zone of the browser.
 */
export function zonedIso(local: string, zone: string): string | null {
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::([0-5]\d)(?:\.\d{1,3})?)?$/.exec(
    local,
  );
  if (parts === null) return null;
  const [year, month, day, hour, minute] = parts.slice(1, 6).map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  if (new Date(wanted).toISOString().slice(0, 16) !== local.slice(0, 16)) return null;
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return null;
  }
  const clockAt = (instant: number): number => {
    const read = Object.fromEntries(
      formatter.formatToParts(new Date(instant)).map(part => [part.type, Number(part.value)]),
    ) as Record<string, number>;
    return Date.UTC(
      read['year'] ?? 0,
      (read['month'] ?? 1) - 1,
      read['day'] ?? 1,
      read['hour'] ?? 0,
      read['minute'] ?? 0,
    );
  };
  // Check both sides of a transition; UTC and local clock can fall on different sides of a DST jump.
  const instant = [0, -86400000, 86400000]
    .map(delta => wanted - (clockAt(wanted + delta) - (wanted + delta)))
    .find(candidate => clockAt(candidate) === wanted);
  if (instant === undefined) return null;
  const offset = (wanted - instant) / 60000;
  const sign = offset < 0 ? '-' : '+';
  const pad = (value: number): string => String(Math.floor(Math.abs(value))).padStart(2, '0');
  return `${local}${parts[6] === undefined ? ':00' : ''}${sign}${pad(offset / 60)}:${pad(offset % 60)}`;
}
