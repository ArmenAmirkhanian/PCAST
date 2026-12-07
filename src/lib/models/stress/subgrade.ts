/**
 * Subgrade support → modulus of subgrade reaction k for the stress model.
 *
 * The stress model is a beam on a Winkler (dense-liquid) foundation, so it
 * needs k. Users who only know the subgrade resilient modulus M_R or CBR are
 * converted here, before the model runs, with the AASHTO (1993) relations:
 *
 *   M_R (psi) = 1500 · CBR        (Heukelom & Klomp; fine-grained soils,
 *                                  soaked CBR ≤ 10)
 *   k (psi/in) = M_R / 19.4       (roadbed with no subbase; static k)
 *
 * Both are approximate. The base layer and the slab are ignored; a MEPDG-style
 * effective-k calculation from the layered system is planned to replace this.
 *
 * All values are in US units (psi, psi/in), like the rest of the stress model.
 */

export type SubgradeInputMode = 'k' | 'mr' | 'cbr';

/** AASHTO (1993) CBR → M_R factor (psi per CBR %). */
export const AASHTO_MR_PER_CBR = 1500;
/** AASHTO (1993) M_R → static k divisor (psi ÷ psi/in → in). */
export const AASHTO_MR_TO_K_DIVISOR = 19.4;
/** Upper CBR for which the 1500·CBR correlation is stated to apply. */
export const AASHTO_CBR_LIMIT = 10;

/** Subgrade resilient modulus M_R (psi) from soaked CBR (%), AASHTO 1993. */
export function mrFromCbr(cbr: number): number {
  return AASHTO_MR_PER_CBR * cbr;
}

/** Static modulus of subgrade reaction k (psi/in) from M_R (psi), AASHTO 1993. */
export function kFromMr(mrPsi: number): number {
  return mrPsi / AASHTO_MR_TO_K_DIVISOR;
}

export type SubgradeSupport = {
  subgradeInput: SubgradeInputMode;
  /** k entered directly (psi/in); used when subgradeInput is 'k' */
  kValue: number;
  /** Subgrade resilient modulus (psi); used when subgradeInput is 'mr' */
  subgradeMrPsi: number;
  /** Soaked CBR (%); used when subgradeInput is 'cbr' */
  subgradeCbr: number;
};

/**
 * The k (psi/in) handed to the stress model for the selected input mode.
 * Returns NaN when the selected input is missing or not positive, so the
 * model's own "k must be positive" check reports it.
 */
export function effectiveKValue(s: SubgradeSupport): number {
  const pos = (v: number) => (Number.isFinite(v) && v > 0 ? v : NaN);
  switch (s.subgradeInput) {
    case 'mr':
      return kFromMr(pos(s.subgradeMrPsi));
    case 'cbr':
      return kFromMr(mrFromCbr(pos(s.subgradeCbr)));
    default:
      return pos(s.kValue);
  }
}
