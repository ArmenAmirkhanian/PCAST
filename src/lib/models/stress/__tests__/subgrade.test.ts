import { describe, it, expect } from 'vitest';
import { mrFromCbr, kFromMr, effectiveKValue } from '../subgrade';

const base = { kValue: 200, subgradeMrPsi: 4000, subgradeCbr: 3 };

describe('AASHTO 1993 subgrade conversions', () => {
  it('M_R = 1500 · CBR', () => {
    expect(mrFromCbr(5)).toBe(7500);
  });

  it('k = M_R / 19.4', () => {
    expect(kFromMr(3880)).toBeCloseTo(200, 10);
  });

  it('uses the direct k in k mode', () => {
    expect(effectiveKValue({ ...base, subgradeInput: 'k' })).toBe(200);
  });

  it('derives k from M_R in mr mode', () => {
    expect(effectiveKValue({ ...base, subgradeInput: 'mr' })).toBeCloseTo(4000 / 19.4, 10);
  });

  it('chains CBR → M_R → k in cbr mode', () => {
    expect(effectiveKValue({ ...base, subgradeInput: 'cbr' })).toBeCloseTo((1500 * 3) / 19.4, 10);
  });

  it('returns NaN for a missing or non-positive selected input', () => {
    expect(effectiveKValue({ ...base, subgradeInput: 'mr', subgradeMrPsi: 0 })).toBeNaN();
    expect(effectiveKValue({ ...base, subgradeInput: 'cbr', subgradeCbr: NaN })).toBeNaN();
  });
});
