import { zonedIso } from './campaign-time';

describe('zonedIso', () => {
  it('gives the instant of a local clock time in the named zone, with the offset of that day', () => {
    expect(zonedIso('2026-11-20T09:30', 'Europe/Berlin')).toBe('2026-11-20T09:30:00+01:00');
    expect(zonedIso('2026-07-20T09:30', 'Europe/Berlin')).toBe('2026-07-20T09:30:00+02:00');
    expect(zonedIso('2026-07-20T09:30', 'America/New_York')).toBe('2026-07-20T09:30:00-04:00');
    expect(zonedIso('2026-11-20T09:30', 'Asia/Kolkata')).toBe('2026-11-20T09:30:00+05:30');
    expect(zonedIso('2026-11-20T09:30', 'UTC')).toBe('2026-11-20T09:30:00+00:00');
  });

  it('accepts native seconds and valid times immediately after a DST jump', () => {
    expect(zonedIso('2026-12-01T09:30:25', 'Europe/Berlin')).toBe('2026-12-01T09:30:25+01:00');
    expect(zonedIso('2027-03-28T03:30', 'Europe/Berlin')).toBe('2027-03-28T03:30:00+02:00');
    expect(zonedIso('2027-03-28T01:30', 'Europe/Berlin')).toBe('2027-03-28T01:30:00+01:00');
    expect(zonedIso('2027-03-14T03:30', 'America/New_York')).toBe('2027-03-14T03:30:00-04:00');
    expect(zonedIso('2026-10-25T02:30', 'Europe/Berlin')).toBe('2026-10-25T02:30:00+01:00');
    expect(zonedIso('2026-02-30T09:30', 'Europe/Berlin')).toBeNull();
  });

  it('refuses a time that does not exist, a malformed value and an unknown zone', () => {
    // the clock jumps from 02:00 to 03:00 on 29 March 2026 in Berlin
    expect(zonedIso('2026-03-29T02:30', 'Europe/Berlin')).toBeNull();
    expect(zonedIso('tomorrow', 'Europe/Berlin')).toBeNull();
    expect(zonedIso('2026-11-20T09:30', 'Nowhere/Land')).toBeNull();
  });
});
