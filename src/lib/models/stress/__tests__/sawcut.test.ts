/**
 * Tests for the saw-cut window: the latest safe saw-cut hour must be one hour
 * before the uncut slab's natural crack, must not depend on the planned cut,
 * and must agree with the main run's verdict.
 */

import { describe, it, expect } from 'vitest';
import { runStressModel } from '../run';
import { assessSawCutWindow, rateSawCut } from '../sawcut';
import type { StressModelInput, HourlyInput } from '../types';

const START = 10;
const END = 20;

function hourlyInputs(strength: number | undefined): HourlyInput[] {
  return Array.from({ length: END - START + 1 }, (_, i) => ({
    hour: START + i,
    elasticModulus: 3_000_000,
    uniformTempChange: -10 - i,
    gradientTempChange: -20 - i,
    ...(strength === undefined ? {} : { tensileStrength: strength })
  }));
}

function model(strength: number | undefined, sawCutHour?: number): StressModelInput {
  return {
    startHour: START,
    endHour: END,
    slab: {
      thickness: 9,
      poissonRatio: 0.15,
      cote: 5e-6,
      kValue: 100,
      jointSpacingFt: 15,
      frictionCoefficient: 1
    },
    sawcutNormalized: 0.25,
    ...(sawCutHour !== undefined ? { sawCutHour } : {}),
    hourlyInputs: hourlyInputs(strength)
  };
}

// Same fixture as cracking.test.ts: 330 psi cracks the continuous slab
// mid-window, 200 psi at the first hour, 5000 psi never.
const CRACKS_MIDWAY = 330;
const CRACKS_EARLY = 200;
const NEVER_CRACKS = 5000;

describe('assessSawCutWindow', () => {
  it('puts the latest safe saw-cut one hour before the uncut crack', () => {
    const w = assessSawCutWindow(model(CRACKS_MIDWAY, END));
    expect(w.status).toBe('window');
    // With the cut at the end of the window the main run cracks naturally at
    // the same hour the window search finds.
    const full = runStressModel(model(CRACKS_MIDWAY, END));
    expect(w.uncutCrackHour).toBe(full.cracking.naturalCrackHour);
    expect(w.latestSafeHour).toBe(w.uncutCrackHour! - 1);
  });

  it('does not depend on the planned saw-cut', () => {
    const a = assessSawCutWindow(model(CRACKS_MIDWAY, 12));
    const b = assessSawCutWindow(model(CRACKS_MIDWAY, 19));
    expect(a.uncutCrackHour).toBe(b.uncutCrackHour);
    expect(a.latestSafeHour).toBe(b.latestSafeHour);
  });

  it('a cut at the latest safe hour beats the natural crack in the full run', () => {
    const w = assessSawCutWindow(model(CRACKS_MIDWAY, END));
    const atLatest = runStressModel(model(CRACKS_MIDWAY, w.latestSafeHour!));
    expect(atLatest.cracking.verdict).toBe('ok');
    const late = runStressModel(model(CRACKS_MIDWAY, w.uncutCrackHour! + 1));
    expect(late.cracking.verdict).toBe('crackedBeforeSawCut');
  });

  it('reports the margin and rates it', () => {
    const w0 = assessSawCutWindow(model(CRACKS_MIDWAY, END));
    const latest = w0.latestSafeHour!;
    expect(assessSawCutWindow(model(CRACKS_MIDWAY, latest)).marginHours).toBe(0);
    expect(assessSawCutWindow(model(CRACKS_MIDWAY, latest)).risk).toBe('moderate');
    expect(assessSawCutWindow(model(CRACKS_MIDWAY, latest + 1)).risk).toBe('high');
    expect(assessSawCutWindow(model(CRACKS_MIDWAY, latest - 3)).marginHours).toBe(3);
  });

  it('reports no crack in the window for strong concrete, rated Low', () => {
    const w = assessSawCutWindow(model(NEVER_CRACKS, 15));
    expect(w.status).toBe('noCrackInWindow');
    expect(w.latestSafeHour).toBeUndefined();
    expect(w.risk).toBe('low');
  });

  it('reports no feasible window when the slab cracks at set', () => {
    const w = assessSawCutWindow(model(CRACKS_EARLY, 15));
    expect(w.status).toBe('noFeasibleWindow');
    expect(w.uncutCrackHour).toBe(START);
    expect(w.risk).toBe('high');
  });

  it('cannot judge without strength data', () => {
    const w = assessSawCutWindow(model(undefined, 15));
    expect(w.status).toBe('noStrengthData');
    expect(w.risk).toBeUndefined();
  });

  it('gives no rating without a planned cut', () => {
    const w = assessSawCutWindow(model(CRACKS_MIDWAY));
    expect(w.status).toBe('window');
    expect(w.risk).toBeUndefined();
  });
});

describe('rateSawCut', () => {
  it('applies the margin thresholds', () => {
    expect(rateSawCut('window', -1, 12, 2)).toBe('high');
    expect(rateSawCut('window', 0, 12, 2)).toBe('moderate');
    expect(rateSawCut('window', 1, 12, 2)).toBe('moderate');
    expect(rateSawCut('window', 2, 12, 2)).toBe('low');
  });
});
