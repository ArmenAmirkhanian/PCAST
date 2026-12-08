import { describe, expect, it } from 'vitest';
import {
  assessEvaporation,
  evapLevel,
  EVAP_CAUTION_KG,
  EVAP_LIMIT_KG,
  EVAP_WINDOW_HOURS,
  hourSpanLabel,
  unoEvaporationRate
} from '../evaporation';
import { dewPointFromRh, rhFromDewPoint, rhOrNull } from '../humidity';

describe('unoEvaporationRate (ACI 305R-10 Eq. 2.1.5)', () => {
  it('matches a hand evaluation of the Uno equation', () => {
    // Tc = Ta = 27 °C, RH 50 %, V = 16 km/h:
    //   (27+18)^2.5 = 45^2.5 = 13 584.1
    //   E = 5 · (13 584.1 − 0.5 · 13 584.1) · (16 + 4) · 1e-6 = 0.6792
    expect(unoEvaporationRate(27, 27, 50, 16)).toBeCloseTo(0.6792, 3);
  });

  it('gives a hot, dry, windy pour well over the ACI limit', () => {
    // Tc 32 °C, Ta 35 °C, RH 15 %, 30 km/h — a mountain-west afternoon.
    const e = unoEvaporationRate(32, 35, 15, 30);
    expect(e).toBeGreaterThan(EVAP_LIMIT_KG);
  });

  it('is zero when the air is saturated at the concrete temperature', () => {
    expect(unoEvaporationRate(20, 20, 100, 25)).toBeCloseTo(0, 10);
  });

  it('never reports a negative rate (air warmer and wetter than the surface)', () => {
    expect(unoEvaporationRate(10, 30, 100, 20)).toBe(0);
  });

  it('rises with wind, concrete temperature, and dryness', () => {
    const base = unoEvaporationRate(25, 25, 50, 10);
    expect(unoEvaporationRate(25, 25, 50, 20)).toBeGreaterThan(base);
    expect(unoEvaporationRate(30, 25, 50, 10)).toBeGreaterThan(base);
    expect(unoEvaporationRate(25, 25, 30, 10)).toBeGreaterThan(base);
  });
});

describe('evapLevel', () => {
  it('bands rates against the ACI 305R thresholds', () => {
    expect(evapLevel(0.2)).toBe('ok');
    expect(evapLevel(EVAP_CAUTION_KG)).toBe('caution');
    expect(evapLevel(0.99)).toBe('caution');
    expect(evapLevel(EVAP_LIMIT_KG)).toBe('high');
  });
});

describe('assessEvaporation', () => {
  const rows = Array.from({ length: 72 }, (_, i) => ({
    offsetHr: i,
    airTempC: 30,
    windMps: i === 2 ? 10 : 2,
    rhPct: i === 5 ? null : 20
  }));

  it('assesses only the first EVAP_WINDOW_HOURS hours, numbered as hours after placement', () => {
    const a = assessEvaporation(rows, 30)!;
    expect(a.hours).toHaveLength(EVAP_WINDOW_HOURS);
    expect(a.hours[0].hour).toBe(0);
    expect(a.hours.at(-1)!.hour).toBe(EVAP_WINDOW_HOURS - 1);
  });

  it('finds the peak hour and skips hours without humidity', () => {
    const a = assessEvaporation(rows, 30)!;
    expect(a.peakHour).toBe(2); // offset 2 is the windy hour
    expect(a.missingRhHours).toEqual([5]);
    expect(a.hours[5].rateKg).toBeNull();
  });

  it('uses the supplied concrete temperature for every hour', () => {
    const cool = assessEvaporation(rows, 10)!;
    const warm = assessEvaporation(rows, 35)!;
    expect(warm.peakRateKg!).toBeGreaterThan(cool.peakRateKg!);
    expect(warm.concreteTempC).toBe(35);
  });

  it('returns null without a concrete temperature or weather', () => {
    expect(assessEvaporation(rows, null)).toBeNull();
    expect(assessEvaporation([], 20)).toBeNull();
  });
});

describe('hourSpanLabel', () => {
  it('collapses consecutive hours', () => {
    expect(hourSpanLabel([3, 1, 2, 7, 9, 10])).toBe('hours 1–3, 7, 9–10 after placement');
    expect(hourSpanLabel([4])).toBe('hour 4 after placement');
    expect(hourSpanLabel([])).toBe('');
  });
});

describe('humidity conversions', () => {
  it('gives 100 % RH when dew point equals air temperature', () => {
    expect(rhFromDewPoint(18, 18)).toBeCloseTo(100, 6);
  });

  it('matches a psychrometric reference point', () => {
    // 30 °C air, 20 °C dew point → about 55 % RH.
    expect(rhFromDewPoint(30, 20)).toBeCloseTo(55.1, 0);
  });

  it('round-trips RH → dew point → RH', () => {
    for (const [t, rh] of [
      [-10, 70],
      [5, 40],
      [25, 15],
      [38, 90]
    ]) {
      expect(rhFromDewPoint(t, dewPointFromRh(t, rh))).toBeCloseTo(rh, 6);
    }
  });

  it('propagates missing values', () => {
    expect(rhOrNull(null, 10)).toBeNull();
    expect(rhOrNull(20, null)).toBeNull();
  });
});
