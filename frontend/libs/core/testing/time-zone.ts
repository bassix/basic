/**
 * Makes `zone` the time zone of every date format that names none, as on a computer in that zone. The pipeline runs in
 * UTC, where a forgotten time zone changes nothing. Undone by `jest.restoreAllMocks()`.
 */
export function inTimeZone(zone: string): void {
  const Original = Intl.DateTimeFormat;

  jest
    .spyOn(Intl, 'DateTimeFormat')
    .mockImplementation(
      (locales, options) => new Original(locales, { timeZone: zone, ...options }),
    );
}
