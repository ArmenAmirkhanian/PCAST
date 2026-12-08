/**
 * Hard-limit validation for user inputs. Pure functions so they can be unit
 * tested and shared by every tab. Limits come from ./limits.ts.
 */

import { INPUT_LIMITS, type InputLimit, type LimitKey } from './limits';

export interface EffectiveRange {
  min: number | null;
  max: number | null;
  minExclusive: boolean;
  maxExclusive: boolean;
}

/** The range actually enforced: the user's bound where set, else the built-in one. */
export function effectiveRange(key: LimitKey): EffectiveRange {
  const l: InputLimit = INPUT_LIMITS[key];
  return {
    min: l.min ?? l.builtInMin,
    max: l.max ?? l.builtInMax,
    minExclusive: !!l.minExclusive,
    maxExclusive: !!l.maxExclusive,
  };
}

/** Formats a canonical value for a message; defaults to the canonical unit. */
export type ValueFormatter = (canonical: number) => string;

function defaultFormatter(key: LimitKey): ValueFormatter {
  const unit = INPUT_LIMITS[key].unit;
  return (v) => `${Number(v.toPrecision(6))}${unit ? ` ${unit}` : ''}`;
}

/** "between 0.37 and 0.45", "greater than 0 psi", "at most 0.7" … */
export function describeRange(key: LimitKey, fmt: ValueFormatter = defaultFormatter(key)): string {
  const r = effectiveRange(key);
  const lo = r.min === null ? null : fmt(r.min);
  const hi = r.max === null ? null : fmt(r.max);
  if (lo !== null && hi !== null) {
    if (!r.minExclusive && !r.maxExclusive) return `between ${lo} and ${hi}`;
    const left = r.minExclusive ? `greater than ${lo}` : `at least ${lo}`;
    const right = r.maxExclusive ? `less than ${hi}` : `at most ${hi}`;
    return `${left} and ${right}`;
  }
  if (lo !== null) return r.minExclusive ? `greater than ${lo}` : `at least ${lo}`;
  if (hi !== null) return r.maxExclusive ? `less than ${hi}` : `at most ${hi}`;
  return 'any number';
}

/**
 * Checks one value against its hard limit. Returns an error message, or null
 * when the value is allowed. A blank or non-numeric value is reported as
 * missing unless `allowBlank` is set.
 *
 * `value` must be in the canonical unit of the limit; `fmt` controls how the
 * bounds are printed (e.g. converted to metric for display).
 */
export function checkLimit(
  key: LimitKey,
  value: number | '' | null | undefined,
  opts: { allowBlank?: boolean; fmt?: ValueFormatter } = {},
): string | null {
  const label = INPUT_LIMITS[key].label;
  if (value === '' || value === null || value === undefined || !Number.isFinite(value)) {
    return opts.allowBlank ? null : `${label} is required.`;
  }
  const r = effectiveRange(key);
  const below = r.min !== null && (r.minExclusive ? value <= r.min : value < r.min);
  const above = r.max !== null && (r.maxExclusive ? value >= r.max : value > r.max);
  if (below || above) {
    return `${label} must be ${describeRange(key, opts.fmt ?? defaultFormatter(key))}.`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Strength development curve
// ---------------------------------------------------------------------------

export interface CurvePointInput {
  ageDays: number | '';
  fcPsi: number | '';
}

export interface CurveValidation {
  /** One entry per input row: the problem with that row, or null. */
  rowErrors: (string | null)[];
  /** Problems with the curve as a whole. */
  errors: string[];
  /** Rows with both an age and a strength. */
  completeRows: number;
  /** True when every row is blank (the model then uses the KIC fallback). */
  allBlank: boolean;
}

/**
 * Validates a compressive-strength development curve:
 *   • each filled row needs both an age and a strength, each within limits;
 *   • ages must be distinct;
 *   • strength may not decrease with age;
 *   • at least three complete rows are needed.
 * An entirely blank curve is not an error — the model falls back to the KIC
 * strength — and is flagged with `allBlank`.
 */
export function validateStrengthCurve(
  points: CurvePointInput[],
  fmtFc?: ValueFormatter,
): CurveValidation {
  const rowErrors: (string | null)[] = points.map(() => null);
  const errors: string[] = [];
  const complete: { i: number; age: number; fc: number }[] = [];
  let blankRows = 0;

  points.forEach((p, i) => {
    const hasAge = typeof p.ageDays === 'number' && Number.isFinite(p.ageDays);
    const hasFc = typeof p.fcPsi === 'number' && Number.isFinite(p.fcPsi);
    if (!hasAge && !hasFc) {
      blankRows++;
      return;
    }
    if (!hasAge || !hasFc) {
      rowErrors[i] = hasAge ? 'Enter a strength for this age.' : 'Enter an age for this strength.';
      return;
    }
    const ageErr = checkLimit('curveAgeDays', p.ageDays as number);
    const fcErr = checkLimit('curveFcPsi', p.fcPsi as number, { fmt: fmtFc });
    if (ageErr || fcErr) {
      rowErrors[i] = [ageErr, fcErr].filter(Boolean).join(' ');
      return;
    }
    complete.push({ i, age: p.ageDays as number, fc: p.fcPsi as number });
  });

  const allBlank = blankRows === points.length;
  if (allBlank) return { rowErrors, errors, completeRows: 0, allBlank };

  // Duplicate ages
  const byAge = new Map<number, number>();
  for (const c of complete) {
    const prev = byAge.get(c.age);
    if (prev !== undefined) {
      rowErrors[c.i] = `Age ${c.age} days is entered twice.`;
    } else {
      byAge.set(c.age, c.i);
    }
  }

  // Strength must not decrease as age increases.
  const sorted = [...complete].filter((c) => rowErrors[c.i] === null).sort((a, b) => a.age - b.age);
  for (let k = 1; k < sorted.length; k++) {
    const lo = sorted[k - 1];
    const hi = sorted[k];
    if (hi.fc < lo.fc) {
      rowErrors[hi.i] =
        `Strength at ${hi.age} days is lower than at ${lo.age} days. ` +
        'Strength cannot decrease with age.';
    }
  }

  const validRows = complete.filter((c) => rowErrors[c.i] === null).length;
  if (rowErrors.every((e) => e === null) && validRows < 3) {
    errors.push(`The strength curve needs at least 3 complete points (${validRows} entered).`);
  }

  return { rowErrors, errors, completeRows: validRows, allBlank };
}
