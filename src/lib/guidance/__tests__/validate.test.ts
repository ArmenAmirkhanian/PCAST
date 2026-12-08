/**
 * Validation logic for hard input limits. The tests derive bounds from
 * effectiveRange() rather than hard-coding them, so they keep passing as the
 * limits in limits.ts are filled in.
 */
import { describe, it, expect } from 'vitest';
import { checkLimit, describeRange, effectiveRange, validateStrengthCurve } from '../validate';
import { INPUT_LIMITS, type LimitKey } from '../limits';

const KEYS = Object.keys(INPUT_LIMITS) as LimitKey[];

describe('limits table', () => {
  it('never sets a min above its max', () => {
    for (const k of KEYS) {
      const r = effectiveRange(k);
      if (r.min !== null && r.max !== null) expect(r.min, k).toBeLessThanOrEqual(r.max);
    }
  });

  it('enforces the published w/cm range', () => {
    expect(effectiveRange('waterCementRatio')).toMatchObject({ min: 0.37, max: 0.45 });
  });
});

describe('checkLimit', () => {
  it('accepts both bounds of an inclusive range and rejects just outside', () => {
    expect(checkLimit('waterCementRatio', 0.37)).toBeNull();
    expect(checkLimit('waterCementRatio', 0.45)).toBeNull();
    expect(checkLimit('waterCementRatio', 0.36)).toMatch(/w\/cm must be between 0.37 and 0.45/);
    expect(checkLimit('waterCementRatio', 0.6)).not.toBeNull();
  });

  it('honours exclusive bounds', () => {
    const r = effectiveRange('poissonRatio');
    expect(r.maxExclusive).toBe(true);
    expect(checkLimit('poissonRatio', r.max!)).not.toBeNull();
    expect(checkLimit('poissonRatio', 0.15)).toBeNull();
  });

  it('reports blank values as required unless blank is allowed', () => {
    expect(checkLimit('kValue', '')).toMatch(/required/);
    expect(checkLimit('kValue', NaN)).toMatch(/required/);
    expect(checkLimit('sawcutNormalized', '', { allowBlank: true })).toBeNull();
  });

  it('uses the formatter for bounds in the message', () => {
    const r = effectiveRange('kValue');
    const msg = checkLimit('kValue', (r.min ?? 0) - 1, { fmt: (v) => `${v} UNITS` });
    expect(msg).toContain('UNITS');
  });

  it('accepts the shipped stress defaults', () => {
    expect(checkLimit('matureModulusPsi', 4_500_000)).toBeNull();
    expect(checkLimit('coteMicroPerF', 5.5)).toBeNull();
    expect(checkLimit('kValue', 200)).toBeNull();
    expect(checkLimit('frictionCoefficient', 1.5)).toBeNull();
    expect(checkLimit('sawcutNormalized', 0.25)).toBeNull();
  });
});

describe('describeRange', () => {
  it('words open and closed ranges', () => {
    expect(describeRange('waterCementRatio')).toBe('between 0.37 and 0.45');
    expect(describeRange('poissonRatio')).toMatch(/less than 0.5/);
  });
});

describe('validateStrengthCurve', () => {
  const pt = (ageDays: number | '', fcPsi: number | '') => ({ ageDays, fcPsi });

  it('accepts an increasing curve', () => {
    const v = validateStrengthCurve([pt(1, 1500), pt(7, 3500), pt(28, 4500)]);
    expect(v.errors).toEqual([]);
    expect(v.rowErrors.every((e) => e === null)).toBe(true);
    expect(v.completeRows).toBe(3);
  });

  it('accepts a flat segment (equal strength at later age)', () => {
    const v = validateStrengthCurve([pt(1, 1500), pt(7, 4500), pt(28, 4500)]);
    expect(v.rowErrors.every((e) => e === null)).toBe(true);
  });

  it('flags a strength that decreases with age (TAC comment 69)', () => {
    const v = validateStrengthCurve([pt(1, 1500), pt(7, 4000), pt(28, 3000)]);
    expect(v.rowErrors[2]).toMatch(/cannot decrease/);
  });

  it('judges order by age, not by row order', () => {
    const v = validateStrengthCurve([pt(28, 4500), pt(1, 1500), pt(7, 3500)]);
    expect(v.rowErrors.every((e) => e === null)).toBe(true);
  });

  it('flags repeated ages', () => {
    const v = validateStrengthCurve([pt(1, 1500), pt(7, 3500), pt(7, 3600), pt(28, 4500)]);
    expect(v.rowErrors[2]).toMatch(/twice/);
  });

  it('flags half-filled rows', () => {
    const v = validateStrengthCurve([pt(1, ''), pt(7, 3500), pt(28, 4500)]);
    expect(v.rowErrors[0]).toMatch(/Enter a strength/);
  });

  it('requires three complete points', () => {
    const v = validateStrengthCurve([pt(7, 3500), pt(28, 4500), pt('', '')]);
    expect(v.errors[0]).toMatch(/at least 3/);
  });

  it('treats an entirely blank curve as the KIC fallback, not an error', () => {
    const v = validateStrengthCurve([pt('', ''), pt('', ''), pt('', '')]);
    expect(v.allBlank).toBe(true);
    expect(v.errors).toEqual([]);
  });
});
