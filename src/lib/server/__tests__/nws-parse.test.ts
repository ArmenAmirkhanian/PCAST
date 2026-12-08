import { describe, it, expect } from 'vitest';
import {
  assessCoverage,
  buildForecastRows,
  durationToHours,
  expandSeries,
  kmhToMps,
  NwsError,
  parseValidTime,
  type GridpointProps,
  type NwsSeries
} from '../nws-parse';

const HOUR = 3_600_000;
const CHICAGO = 'America/Chicago';

/**
 * Build a gridpoint series: `count` entries of `stepHours` each, starting at
 * `startISO`. `valueFn` receives the entry index.
 */
function series(
  startISO: string,
  count: number,
  stepHours: number,
  valueFn: (i: number) => number | null
): NwsSeries {
  const startMs = Date.parse(startISO);
  return {
    values: Array.from({ length: count }, (_, i) => ({
      validTime: `${new Date(startMs + i * stepHours * HOUR).toISOString()}/PT${stepHours}H`,
      value: valueFn(i)
    }))
  };
}

/** A grid payload covering `hours` from `startISO` at 1-hour resolution. */
function grid(startISO: string, hours = 200): GridpointProps {
  return {
    gridId: 'BMX',
    gridX: 62,
    gridY: 88,
    updateTime: startISO,
    elevation: { value: 152.4 },
    temperature: series(startISO, hours, 1, (i) => 20 + (i % 24) * 0.5),
    windSpeed: series(startISO, hours, 1, () => 18), // km/h → 5 m/s
    skyCover: series(startISO, hours, 1, (i) => (i % 10) * 10),
    // NWS issues precipitation in multi-hour blocks, not hourly like the rest.
    probabilityOfPrecipitation: series(startISO, Math.ceil(hours / 6), 6, () => 10),
    quantitativePrecipitation: series(startISO, Math.ceil(hours / 6), 6, () => 0)
  };
}

describe('durationToHours', () => {
  it('parses the spans NWS actually emits', () => {
    expect(durationToHours('PT1H')).toBe(1);
    expect(durationToHours('PT3H')).toBe(3);
    expect(durationToHours('PT6H')).toBe(6);
    expect(durationToHours('P1D')).toBe(24);
    expect(durationToHours('P1DT6H')).toBe(30);
  });

  it('rounds partial hours up so the slot is still claimed', () => {
    expect(durationToHours('PT30M')).toBe(1);
    expect(durationToHours('PT90M')).toBe(2);
  });

  it('rejects garbage', () => {
    expect(() => durationToHours('3 hours')).toThrow(/Unparseable/);
  });
});

describe('parseValidTime', () => {
  it('splits instant from span', () => {
    const { startMs, hours } = parseValidTime('2026-08-11T18:00:00+00:00/PT3H');
    expect(startMs).toBe(Date.parse('2026-08-11T18:00:00Z'));
    expect(hours).toBe(3);
  });

  it('rejects a value with no span', () => {
    expect(() => parseValidTime('2026-08-11T18:00:00Z')).toThrow(/Unparseable/);
  });
});

describe('expandSeries', () => {
  it('expands multi-hour intervals into one key per hour', () => {
    const map = expandSeries({
      values: [
        { validTime: '2026-08-11T18:00:00+00:00/PT1H', value: 1 },
        { validTime: '2026-08-11T19:00:00+00:00/PT3H', value: 2 },
        { validTime: '2026-08-11T22:00:00+00:00/PT6H', value: 3 }
      ]
    });
    expect(map.size).toBe(10);
    expect(map.get(Date.parse('2026-08-11T18:00:00Z'))).toBe(1);
    expect(map.get(Date.parse('2026-08-11T21:00:00Z'))).toBe(2);
    expect(map.get(Date.parse('2026-08-12T03:00:00Z'))).toBe(3);
    expect(map.has(Date.parse('2026-08-12T04:00:00Z'))).toBe(false);
  });

  it('applies the unit conversion but preserves nulls', () => {
    const map = expandSeries(
      {
        values: [
          { validTime: '2026-08-11T18:00:00+00:00/PT1H', value: 18 },
          { validTime: '2026-08-11T19:00:00+00:00/PT1H', value: null }
        ]
      },
      kmhToMps
    );
    expect(map.get(Date.parse('2026-08-11T18:00:00Z'))).toBeCloseTo(5, 10);
    expect(map.get(Date.parse('2026-08-11T19:00:00Z'))).toBeNull();
  });

  it('treats a missing series as empty rather than throwing', () => {
    expect(expandSeries(undefined).size).toBe(0);
  });
});

describe('buildForecastRows', () => {
  const start = Date.parse('2026-08-11T17:00:00Z'); // 12:00 CDT

  it('produces 72 contiguous rows in site-local wall clock', () => {
    const { rows } = buildForecastRows(grid('2026-08-11T17:00:00Z'), start, CHICAGO);
    expect(rows).toHaveLength(72);
    expect(rows.map((r) => r.offsetHr)).toEqual(Array.from({ length: 72 }, (_, i) => i));
    expect(rows[0]).toMatchObject({ year: 2026, month: 8, day: 11, hour: 12, estimated: false });
    expect(rows[12]).toMatchObject({ day: 12, hour: 0 });
    expect(rows[71]).toMatchObject({ day: 14, hour: 11 });
  });

  it('converts units onto the thermal model contract', () => {
    const { rows } = buildForecastRows(grid('2026-08-11T17:00:00Z'), start, CHICAGO);
    expect(rows[0].airTempC).toBe(20);
    expect(rows[0].windMps).toBeCloseTo(5, 10);
    expect(rows[0].cloudPct).toBe(0);
    expect(rows[3].cloudPct).toBe(30);
  });

  it('carries a null sky cover through instead of substituting a number', () => {
    const g = grid('2026-08-11T17:00:00Z');
    g.skyCover = series('2026-08-11T17:00:00Z', 200, 1, () => null);
    const { rows } = buildForecastRows(g, start, CHICAGO);
    expect(rows.every((r) => r.cloudPct === null)).toBe(true);
    // A null cloud value is data, not a gap — the row is still a direct hit.
    expect(rows.every((r) => r.estimated === false)).toBe(true);
  });

  it('rolls the month and year over correctly', () => {
    const nye = Date.parse('2026-12-31T18:00:00Z'); // 12:00 CST
    const { rows } = buildForecastRows(grid('2026-12-31T18:00:00Z'), nye, CHICAGO);
    expect(rows[0]).toMatchObject({ year: 2026, month: 12, day: 31, hour: 12 });
    expect(rows[12]).toMatchObject({ year: 2027, month: 1, day: 1, hour: 0 });
  });

  it('repeats the local hour across the fall-back DST transition', () => {
    // 2026-11-01: 02:00 CDT → 01:00 CST, so local 01:00 occurs twice.
    const s = Date.parse('2026-11-01T04:00:00Z'); // 23:00 CDT on 10-31
    const { rows } = buildForecastRows(grid('2026-11-01T04:00:00Z'), s, CHICAGO);
    expect(rows.slice(0, 5).map((r) => r.hour)).toEqual([23, 0, 1, 1, 2]);
  });

  it('skips the local hour across the spring-forward DST transition', () => {
    // 2026-03-08: 02:00 CST → 03:00 CDT, so local 02:00 never occurs.
    const s = Date.parse('2026-03-08T06:00:00Z'); // 00:00 CST
    const { rows } = buildForecastRows(grid('2026-03-08T06:00:00Z'), s, CHICAGO);
    expect(rows.slice(0, 4).map((r) => r.hour)).toEqual([0, 1, 3, 4]);
  });

  describe('clamp-and-flag', () => {
    it('holds the earliest value for hours before the forecast begins', () => {
      // Forecast starts 3 h after the requested placement time.
      const g = grid('2026-08-11T20:00:00Z');
      const { rows, estimatedLeadingHours } = buildForecastRows(g, start, CHICAGO);
      expect(estimatedLeadingHours).toBe(3);
      expect(rows.slice(0, 3).every((r) => r.estimated)).toBe(true);
      expect(rows[3].estimated).toBe(false);
      // The clamped rows hold the first real forecast value.
      expect(rows[0].airTempC).toBe(rows[3].airTempC);
      expect(rows[0].windMps).toBe(rows[3].windMps);
      // Wall-clock labelling is unaffected by the clamp.
      expect(rows[0]).toMatchObject({ day: 11, hour: 12 });
    });

    it('flags an interior gap without shifting any offsets', () => {
      const g = grid('2026-08-11T17:00:00Z');
      // Drop the entry covering offset 5.
      const dropped = Date.parse('2026-08-11T22:00:00Z');
      g.temperature = {
        values: (g.temperature?.values ?? []).filter(
          (v) => Date.parse(v.validTime.split('/')[0]) !== dropped
        )
      };
      const { rows, estimatedLeadingHours } = buildForecastRows(g, start, CHICAGO);
      expect(estimatedLeadingHours).toBe(0); // a gap is not a leading clamp
      expect(rows[5].estimated).toBe(true);
      expect(rows[5].airTempC).toBe(rows[4].airTempC); // held from the hour before
      expect(rows[4].estimated).toBe(false);
      expect(rows[6].estimated).toBe(false);
      expect(rows).toHaveLength(72);
    });
  });

  it('refuses a window that runs past the end of the grid', () => {
    const g = grid('2026-08-11T17:00:00Z', 48); // only 48 h available
    expect(() => buildForecastRows(g, start, CHICAGO)).toThrow(NwsError);
    expect(() => buildForecastRows(g, start, CHICAGO)).toThrow(/ends 24 hour\(s\) before/);
  });

  it('refuses a window that ends before the forecast begins', () => {
    const g = grid('2026-08-11T17:00:00Z');
    const lastYear = Date.parse('2025-08-11T17:00:00Z');
    expect(() => buildForecastRows(g, lastYear, CHICAGO)).toThrow(
      /ends before the current forecast begins/
    );
  });

  it('refuses a payload with no temperature series', () => {
    const g = grid('2026-08-11T17:00:00Z');
    delete g.temperature;
    expect(() => buildForecastRows(g, start, CHICAGO)).toThrow(/no temperature series/);
  });

  describe('precipitation', () => {
    it('spreads a multi-hour precipitation block across each of its hours', () => {
      const g = grid('2026-08-11T17:00:00Z');
      // One wet 6-hour block starting at offset 12; dry either side.
      g.probabilityOfPrecipitation = series('2026-08-11T17:00:00Z', 34, 6, (i) =>
        i === 2 ? 80 : 5
      );
      g.quantitativePrecipitation = series('2026-08-11T17:00:00Z', 34, 6, (i) =>
        i === 2 ? 4.5 : 0
      );
      const { rows } = buildForecastRows(g, start, CHICAGO);

      expect(rows[11].precipProbPct).toBe(5);
      // Every hour of the block reports the block's values, not a share of them.
      for (let i = 12; i < 18; i++) {
        expect(rows[i].precipProbPct).toBe(80);
        expect(rows[i].precipAmountMm).toBe(4.5);
      }
      expect(rows[18].precipProbPct).toBe(5);
    });

    it('reports nulls when the grid carries no precipitation series', () => {
      const g = grid('2026-08-11T17:00:00Z');
      delete g.probabilityOfPrecipitation;
      delete g.quantitativePrecipitation;
      const { rows } = buildForecastRows(g, start, CHICAGO);
      expect(rows.every((r) => r.precipProbPct === null)).toBe(true);
      expect(rows.every((r) => r.precipAmountMm === null)).toBe(true);
      // Missing precipitation is not a thermal-model gap — the rows are intact.
      expect(rows.every((r) => r.estimated === false)).toBe(true);
    });

    it('does not let a precipitation gap flag a row as estimated', () => {
      const g = grid('2026-08-11T17:00:00Z');
      g.quantitativePrecipitation = { values: [] };
      const { rows } = buildForecastRows(g, start, CHICAGO);
      expect(rows.every((r) => r.estimated === false)).toBe(true);
    });
  });

  describe('humidity', () => {
    it('reads dew point and relative humidity hour by hour', () => {
      const g = grid('2026-08-11T17:00:00Z');
      g.dewpoint = series('2026-08-11T17:00:00Z', 200, 1, (i) => 10 + i * 0.1);
      // NWS often issues RH in multi-hour blocks.
      g.relativeHumidity = series('2026-08-11T17:00:00Z', 67, 3, (i) => 30 + i);
      const { rows } = buildForecastRows(g, start, CHICAGO);
      // The window starts on the series' first hour.
      expect(rows[0].dewPointC).toBeCloseTo(10, 6);
      expect(rows[5].dewPointC).toBeCloseTo(10.5, 6);
      expect(rows[0].rhPct).toBe(30);
      expect(rows[3].rhPct).toBe(31);
      for (const r of rows) {
        expect(typeof r.dewPointC).toBe('number');
        expect(typeof r.rhPct).toBe('number');
      }
    });

    it('reports nulls, without flagging rows estimated, when humidity is absent', () => {
      const g = grid('2026-08-11T17:00:00Z');
      const { rows } = buildForecastRows(g, start, CHICAGO);
      expect(rows.every((r) => r.dewPointC === null && r.rhPct === null)).toBe(true);
      expect(rows.every((r) => r.estimated === false)).toBe(true);
    });
  });
});

describe('assessCoverage', () => {
  const start = Date.parse('2026-08-11T17:00:00Z');

  // The availability question the Environment tab asks on entry. It is settled
  // by what NWS issued for this cell, not by how the date reads on a calendar —
  // so every case here is expressed as a relationship between two spans.
  it('reports full coverage when the window sits inside the forecast', () => {
    const c = assessCoverage(grid('2026-08-11T17:00:00Z'), start);
    expect(c.status).toBe('covered');
    expect(c.estimatedLeadingHours).toBe(0);
    expect(c.reason).toBeNull();
    expect(c.firstAvailableMs).toBe(start);
    expect(c.requestedEndMs).toBe(start + 71 * HOUR);
  });

  it('reports partial coverage when the start has already passed', () => {
    const c = assessCoverage(grid('2026-08-11T20:00:00Z'), start);
    expect(c.status).toBe('partial');
    expect(c.estimatedLeadingHours).toBe(3);
    expect(c.reason).toMatch(/already passed/);
  });

  it('reports unavailable when the forecast horizon is too short', () => {
    const c = assessCoverage(grid('2026-08-11T17:00:00Z', 48), start);
    expect(c.status).toBe('unavailable');
    expect(c.reason).toMatch(/ends 24 hour\(s\) before/);
  });

  it('reports unavailable for a placement in the past', () => {
    const c = assessCoverage(grid('2026-08-11T17:00:00Z'), Date.parse('2020-06-01T12:00:00Z'));
    expect(c.status).toBe('unavailable');
    expect(c.reason).toMatch(/before the current forecast begins/);
  });

  it('reports unavailable rather than throwing on an empty payload', () => {
    expect(assessCoverage({}, start).status).toBe('unavailable');
  });

  // A start 100 hours out is fine if the grid reaches that far, and a start
  // tomorrow is not if it does not — the horizon is the only thing that counts.
  it('admits a far start the grid reaches, and refuses a near one it does not', () => {
    const far = start + 100 * HOUR;
    expect(assessCoverage(grid('2026-08-11T17:00:00Z', 400), far).status).toBe('covered');
    expect(assessCoverage(grid('2026-08-11T17:00:00Z', 80), far).status).toBe('unavailable');
  });

  it('agrees with what buildForecastRows does on the same payload', () => {
    const g = grid('2026-08-11T20:00:00Z');
    const c = assessCoverage(g, start);
    const built = buildForecastRows(g, start, CHICAGO);
    expect(built.estimatedLeadingHours).toBe(c.estimatedLeadingHours);
    expect(built.firstAvailableMs).toBe(c.firstAvailableMs);
  });
});
