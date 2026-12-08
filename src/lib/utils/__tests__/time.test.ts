import { describe, it, expect } from 'vitest';
import {
  localTodayISO,
  isPastLocalDate,
  parseClockHour,
  sawCutModelHour,
  utcMsToZonedParts,
  zonedToUtcMs
} from '../time';

const CHICAGO = 'America/Chicago';

describe('localTodayISO', () => {
  it('uses the local calendar date, not the UTC one', () => {
    // 2026-08-11T23:30 local. Whatever the runner's zone, the local date must
    // match the Date's own local fields rather than its UTC slice.
    expect(localTodayISO(new Date(2026, 7, 11, 23, 30))).toBe('2026-08-11');
    expect(localTodayISO(new Date(2026, 11, 31, 23, 30))).toBe('2026-12-31');
  });
});







describe('zonedToUtcMs', () => {
  it('resolves a wall-clock hour against the site timezone', () => {
    // CDT (UTC−5) in August.
    expect(zonedToUtcMs('2026-08-11', 12, CHICAGO)).toBe(Date.parse('2026-08-11T17:00:00Z'));
    // CST (UTC−6) in December.
    expect(zonedToUtcMs('2026-12-31', 12, CHICAGO)).toBe(Date.parse('2026-12-31T18:00:00Z'));
    expect(zonedToUtcMs('2026-08-11', 0, CHICAGO)).toBe(Date.parse('2026-08-11T05:00:00Z'));
  });

  it('lands on the right side of both DST transitions', () => {
    // Spring forward 2026-03-08: 01:00 is CST, 03:00 is CDT.
    expect(zonedToUtcMs('2026-03-08', 1, CHICAGO)).toBe(Date.parse('2026-03-08T07:00:00Z'));
    expect(zonedToUtcMs('2026-03-08', 3, CHICAGO)).toBe(Date.parse('2026-03-08T08:00:00Z'));
    // Fall back 2026-11-01: 00:00 is CDT, 02:00 is CST.
    expect(zonedToUtcMs('2026-11-01', 0, CHICAGO)).toBe(Date.parse('2026-11-01T05:00:00Z'));
    expect(zonedToUtcMs('2026-11-01', 2, CHICAGO)).toBe(Date.parse('2026-11-01T08:00:00Z'));
  });

  it('resolves DST gap and repeat hours deterministically', () => {
    // 02:00 on 2026-03-08 does not exist locally → the hour before the jump.
    expect(zonedToUtcMs('2026-03-08', 2, CHICAGO)).toBe(Date.parse('2026-03-08T07:00:00Z'));
    // 01:00 on 2026-11-01 happens twice → the first (CDT) occurrence.
    expect(zonedToUtcMs('2026-11-01', 1, CHICAGO)).toBe(Date.parse('2026-11-01T06:00:00Z'));
  });

  it('round-trips through utcMsToZonedParts', () => {
    const ms = zonedToUtcMs('2026-08-11', 7, CHICAGO);
    expect(utcMsToZonedParts(ms, CHICAGO)).toMatchObject({
      year: 2026,
      month: 8,
      day: 11,
      hour: 7
    });
  });

  it('renders midnight as hour 0, not 24', () => {
    expect(utcMsToZonedParts(Date.parse('2026-08-11T05:00:00Z'), CHICAGO).hour).toBe(0);
  });

  it('rejects a malformed date', () => {
    expect(() => zonedToUtcMs('08/11/2026', 12, CHICAGO)).toThrow(/Invalid date/);
  });
});

describe('parseClockHour', () => {
  it('parses whole-hour clock strings', () => {
    expect(parseClockHour('00:00')).toBe(0);
    expect(parseClockHour('05:00')).toBe(5);
    expect(parseClockHour('17:00')).toBe(17);
    expect(parseClockHour('23:00')).toBe(23);
  });

  it('returns null for empty / malformed / out-of-range values', () => {
    expect(parseClockHour('')).toBeNull();
    expect(parseClockHour('abc')).toBeNull();
    expect(parseClockHour('24:00')).toBeNull();
    expect(parseClockHour('99:00')).toBeNull();
  });
});

describe('sawCutModelHour', () => {
  it('maps a same-day saw-cut to the elapsed-hour index (hour 1 = placement)', () => {
    // Placed 05:00, cut 17:00 → 12 h later → model hour 13.
    expect(sawCutModelHour('17:00', '05:00')).toBe(13);
    // Placed 06:00, cut 10:00 → 4 h later → model hour 5.
    expect(sawCutModelHour('10:00', '06:00')).toBe(5);
  });

  it('wraps past midnight (cut clock earlier than placement → next day)', () => {
    // Placed 22:00, cut 06:00 → 8 h later → model hour 9.
    expect(sawCutModelHour('06:00', '22:00')).toBe(9);
  });

  it('treats a saw-cut at the placement clock as the next day, not instant', () => {
    // Same clock → 24 h later → model hour 25 (you cannot cut fresh concrete).
    expect(sawCutModelHour('05:00', '05:00')).toBe(25);
  });

  it('returns undefined when either time is missing/unparseable', () => {
    expect(sawCutModelHour('', '05:00')).toBeUndefined();
    expect(sawCutModelHour('17:00', '')).toBeUndefined();
    expect(sawCutModelHour('nope', '05:00')).toBeUndefined();
  });
});

describe('isPastLocalDate', () => {
  const now = new Date(2026, 11, 7, 9, 0); // 7 Dec 2026, local
  it('is true only for dates before today', () => {
    expect(isPastLocalDate('2026-12-06', now)).toBe(true);
    expect(isPastLocalDate('2025-12-31', now)).toBe(true);
    expect(isPastLocalDate('2026-12-07', now)).toBe(false);
    expect(isPastLocalDate('2026-12-08', now)).toBe(false);
  });
  it('is false for blank or malformed input', () => {
    expect(isPastLocalDate('', now)).toBe(false);
    expect(isPastLocalDate('12/06/2026', now)).toBe(false);
  });
});
