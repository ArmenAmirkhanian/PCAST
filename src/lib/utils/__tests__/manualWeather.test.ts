import { describe, expect, it } from 'vitest';
import {
  emptyManualRows,
  hoursMissingRh,
  manualCalendar,
  manualRowsToCsv,
  MANUAL_HOURS,
  parseManualCsv,
  validateManualRows,
  type ManualRow
} from '../manualWeather';

const full = (): ManualRow[] =>
  Array.from({ length: MANUAL_HOURS }, () => ({
    airTempC: 25,
    windMps: 3,
    cloudPct: 40,
    rhPct: 50
  }));

describe('manualCalendar', () => {
  it('labels 72 hours from the start, rolling over days and years', () => {
    const cal = manualCalendar('2026-12-31', 22)!;
    expect(cal).toHaveLength(72);
    expect(cal[0]).toEqual({ year: 2026, month: 12, day: 31, hour: 22 });
    expect(cal[2]).toEqual({ year: 2027, month: 1, day: 1, hour: 0 });
    expect(cal[71]).toEqual({ year: 2027, month: 1, day: 3, hour: 21 });
  });

  it('rejects a malformed date', () => {
    expect(manualCalendar('', 5)).toBeNull();
    expect(manualCalendar('12/07/2026', 5)).toBeNull();
  });
});

describe('validateManualRows', () => {
  it('accepts a complete table', () => {
    expect(validateManualRows(full())).toEqual([]);
  });

  it('reports missing required values by hour span', () => {
    const rows = full();
    rows[2].airTempC = null;
    rows[3].airTempC = null;
    rows[9].windMps = null;
    const errs = validateManualRows(rows);
    expect(errs).toContain('Air temperature is missing for hours 2–3 after placement.');
    expect(errs).toContain('Wind speed is missing for hour 9 after placement.');
  });

  it('allows blank RH but flags implausible values', () => {
    const rows = full();
    rows[0].rhPct = null;
    expect(validateManualRows(rows)).toEqual([]);
    expect(hoursMissingRh(rows)).toEqual([0]);
    rows[1].rhPct = 140;
    rows[4].airTempC = 90; // °F typed into a °C table
    const errs = validateManualRows(rows);
    expect(errs.some((e) => e.startsWith('Relative humidity is outside'))).toBe(true);
    expect(errs.some((e) => e.startsWith('Air temperature is outside'))).toBe(true);
  });

  it('flags an empty table', () => {
    expect(validateManualRows(emptyManualRows()).length).toBeGreaterThan(0);
  });
});

describe('parseManualCsv', () => {
  it('reads a US-unit block with a header and converts to SI', () => {
    const csv = 'hour,temp_F,wind_mph,cloud,rh\n0,77,10,20,30\n1,86,5,0,15';
    const r = parseManualCsv(csv, true);
    expect(r.errors).toEqual([]);
    expect(r.imported).toEqual([0, 1]);
    expect(r.rows[0]!.airTempC).toBeCloseTo(25, 6);
    expect(r.rows[0]!.windMps).toBeCloseTo(4.4704, 3);
    expect(r.rows[1]!.rhPct).toBe(15);
    expect(r.rows[2]).toBeNull();
  });

  it('reads tab-separated metric data pasted from a spreadsheet, RH optional', () => {
    const r = parseManualCsv('4\t20.5\t3\t60\n5\t21\t3.5\t55\t', false);
    expect(r.errors).toEqual([]);
    expect(r.rows[4]).toEqual({ airTempC: 20.5, windMps: 3, cloudPct: 60, rhPct: null });
  });

  it('reports bad lines and keeps the good ones', () => {
    const r = parseManualCsv('0,20,3,50,40\n72,20,3,50,40\n1,abc,3,50,40\n2,20,3', false);
    expect(r.imported).toEqual([0]);
    expect(r.errors).toHaveLength(3);
  });

  it('round-trips through manualRowsToCsv', () => {
    const rows = full();
    rows[10].rhPct = null;
    for (const us of [true, false]) {
      const back = parseManualCsv(manualRowsToCsv(rows, us), us);
      expect(back.errors).toEqual([]);
      expect(back.imported).toHaveLength(MANUAL_HOURS);
      expect(back.rows[0]!.airTempC).toBeCloseTo(25, 1);
      expect(back.rows[10]!.rhPct).toBeNull();
    }
  });
});
