import { describe, it, expect } from 'vitest';
import { idwWeights, weightedMean, idwBlendHourly, IDW_COINCIDENT_KM, type IdwHourRow } from '../idw';

const row = (
  offsetHr: number,
  temp: number | null,
  cloud: number | null = null,
  wind: number | null = null,
  dewPoint: number | null = null
): IdwHourRow => ({
  offsetHr,
  month: 7,
  day: 10,
  hour: offsetHr % 24,
  temp,
  cloud,
  wind,
  dewPoint
});

describe('idwWeights', () => {
  it('weights by inverse square distance and sums to 1', () => {
    const w = idwWeights([10, 20, 40]);
    // 1/100 : 1/400 : 1/1600 = 16 : 4 : 1
    expect(w[0]).toBeCloseTo(16 / 21, 12);
    expect(w[1]).toBeCloseTo(4 / 21, 12);
    expect(w[2]).toBeCloseTo(1 / 21, 12);
    expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
  });

  it('gives equal weights at equal distances', () => {
    for (const w of idwWeights([5, 5, 5])) expect(w).toBeCloseTo(1 / 3, 12);
  });

  it('uses a coincident station exclusively', () => {
    expect(idwWeights([30, IDW_COINCIDENT_KM / 2, 0])).toEqual([0, 0, 1]);
    expect(idwWeights([30, 0.05])).toEqual([0, 1]);
  });

  it('ignores unusable distances', () => {
    expect(idwWeights([NaN, 10])).toEqual([0, 1]);
    expect(idwWeights([-1, Infinity])).toEqual([0, 0]);
    expect(idwWeights([])).toEqual([]);
  });

  it('honours the power argument', () => {
    const w = idwWeights([1, 2], 1);
    expect(w[0]).toBeCloseTo(2 / 3, 12);
  });
});

describe('weightedMean', () => {
  it('renormalises over present values', () => {
    expect(weightedMean([10, null, 40], [0.5, 0.3, 0.2])).toBeCloseTo((0.5 * 10 + 0.2 * 40) / 0.7, 12);
  });
  it('is null when nothing is present', () => {
    expect(weightedMean([null, null], [0.5, 0.5])).toBeNull();
    expect(weightedMean([1, 2], [0, 0])).toBeNull();
  });
});

describe('idwBlendHourly', () => {
  it('blends each variable per hour and keeps hour order', () => {
    const out = idwBlendHourly([
      { distanceKm: 10, hourly: [row(1, 20, 50, 2), row(0, 10, 40, 1)] },
      { distanceKm: 20, hourly: [row(0, 30, 80, 5), row(1, 40, null, 6)] }
    ]);
    // weights 0.8 / 0.2
    expect(out.map((r) => r.offsetHr)).toEqual([0, 1]);
    expect(out[0].temp).toBeCloseTo(0.8 * 10 + 0.2 * 30, 12);
    expect(out[0].cloud).toBeCloseTo(0.8 * 40 + 0.2 * 80, 12);
    expect(out[0].wind).toBeCloseTo(0.8 * 1 + 0.2 * 5, 12);
    expect(out[1].temp).toBeCloseTo(0.8 * 20 + 0.2 * 40, 12);
    // second station has no cloud at hour 1: only the first contributes
    expect(out[1].cloud).toBeCloseTo(50, 12);
    expect(out[1]).toMatchObject({ month: 7, day: 10, hour: 1 });
  });

  it('keeps an hour only one station reports', () => {
    const out = idwBlendHourly([
      { distanceKm: 10, hourly: [row(0, 10)] },
      { distanceKm: 20, hourly: [row(0, 30), row(1, 99)] }
    ]);
    expect(out).toHaveLength(2);
    expect(out[1].temp).toBe(99);
  });

  it('blends dew point like temperature, skipping stations without it', () => {
    const out = idwBlendHourly([
      { distanceKm: 10, hourly: [row(0, 20, null, null, 8), row(1, 20, null, null, null)] },
      { distanceKm: 20, hourly: [row(0, 25, null, null, 12), row(1, 25, null, null, 14)] }
    ]);
    expect(out[0].dewPoint).toBeCloseTo(0.8 * 8 + 0.2 * 12, 12);
    expect(out[1].dewPoint).toBeCloseTo(14, 12);
  });

  it('reproduces a single station exactly', () => {
    const hourly = [row(0, 12.3, 10, 2.2), row(1, null, 20, 3.1)];
    expect(idwBlendHourly([{ distanceKm: 7, hourly }])).toEqual(hourly);
  });
});
