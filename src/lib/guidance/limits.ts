/**
 * Hard input limits — the single place to set the range every engineering
 * input must fall within before a model will run.
 *
 * ---------------------------------------------------------------------------
 * HOW TO EDIT
 * ---------------------------------------------------------------------------
 * Fill in `min` and/or `max` for an input. Values are in the canonical unit
 * named in `unit` (US customary unless stated) — metric entries are converted
 * before they are checked, so one set of numbers covers both unit systems.
 *
 *   min / max      Your limit. `null` = not set: the built-in rule below
 *                  applies instead.
 *   builtInMin/Max The rule enforced before these limits existed — the floor
 *                  that keeps the model from failing. Leave these alone; they
 *                  only apply when your `min` / `max` is null.
 *   *Exclusive     true = the bound itself is not allowed (> rather than ≥).
 *                  Applies to whichever bound is in effect.
 *
 * A value outside the effective range is a HARD BLOCK: the field shows a red
 * message and the tab's Run button is disabled until it is corrected. The
 * narrower *typical* ranges shown as guidance live in inputGuidance.ts and
 * never block anything.
 *
 * Limits are inclusive unless marked exclusive, so `min: 0.37, max: 0.45`
 * accepts 0.37 and 0.45.
 */

export interface InputLimit {
  /** Name used in error messages. */
  label: string;
  /** Canonical unit the bounds are expressed in ('' for dimensionless). */
  unit: string;
  min: number | null;
  max: number | null;
  builtInMin: number | null;
  builtInMax: number | null;
  minExclusive?: boolean;
  maxExclusive?: boolean;
}

export const INPUT_LIMITS = {
  // ── Analysis tab ──────────────────────────────────────────────────────────
  setHour: {
    label: 'Final set time',
    unit: 'h',
    min: 1,
    max: 24,
    builtInMin: 1,
    builtInMax: 71, // must leave at least one analyzed hour in the 72-h window
  },
  matureModulusPsi: {
    label: 'Mature modulus E',
    unit: 'psi',
    min: 1000000,
    max: 9000000,
    builtInMin: 0,
    builtInMax: null,
    minExclusive: true,
  },
  poissonRatio: {
    label: "Poisson's ratio",
    unit: '',
    min: 0.10,
    max: 0.30,
    builtInMin: 0,
    builtInMax: 0.5,
    maxExclusive: true,
  },
  /** Entered and checked in ×10⁻⁶ per °F; stored internally as 1/°F. */
  coteMicroPerF: {
    label: 'CTE',
    unit: '×10⁻⁶ /°F',
    min: null,
    max: null,
    builtInMin: 0,
    builtInMax: null,
    minExclusive: true,
  },
  kValue: {
    label: 'Subgrade k',
    unit: 'psi/in',
    min: 20,
    max: 1000,
    builtInMin: 0,
    builtInMax: null,
    minExclusive: true,
  },
  subgradeMrPsi: {
    label: 'Subgrade resilient modulus',
    unit: 'psi',
    min: 1000,
    max: 30000,
    builtInMin: 0,
    builtInMax: null,
    minExclusive: true,
  },
  subgradeCbr: {
    label: 'Subgrade CBR',
    unit: '%',
    min: null,
    max: 20,
    builtInMin: 0,
    builtInMax: null,
    minExclusive: true,
  },
  frictionCoefficient: {
    label: 'Friction coefficient',
    unit: 'psi/in',
    min: null,
    max: null,
    builtInMin: 0,
    builtInMax: null,
  },
  /** Blank (no saw-cut) is always allowed; only a number is checked. */
  sawcutNormalized: {
    label: 'Saw-cut depth ratio a/h',
    unit: '',
    min: null,
    max: null,
    builtInMin: 0,
    builtInMax: 0.7,
  },
  creepA1: {
    label: 'Creep coefficient a₁',
    unit: '',
    min: null,
    max: null,
    builtInMin: null,
    builtInMax: null,
  },
  agingCoefficient: {
    label: 'Aging coefficient χ',
    unit: '',
    min: null,
    max: null,
    builtInMin: null,
    builtInMax: null,
  },

  // ── Materials tab ─────────────────────────────────────────────────────────
  waterCementRatio: {
    label: 'w/cm',
    unit: '',
    min: 0.37,
    max: 0.45,
    builtInMin: null,
    builtInMax: null,
  },
  fc28Psi: {
    label: '28-day compressive strength',
    unit: 'psi',
    min: 1000,
    max: 10000,
    builtInMin: 0,
    builtInMax: null,
    minExclusive: true,
  },
  curveAgeDays: {
    label: 'Strength curve age',
    unit: 'days',
    min: null,
    max: null,
    builtInMin: 0,
    builtInMax: null,
    minExclusive: true,
  },
  curveFcPsi: {
    label: 'Strength curve f′c',
    unit: 'psi',
    min: null,
    max: null,
    builtInMin: 0,
    builtInMax: null,
    minExclusive: true,
  },
  tensileCoeff: {
    label: 'Tensile conversion coefficient C',
    unit: '(psi basis)',
    min: null,
    max: null,
    builtInMin: 0,
    builtInMax: null,
    minExclusive: true,
  },

  // ── Slab Layout tab ───────────────────────────────────────────────────────
  thicknessIn: {
    label: 'Slab thickness',
    unit: 'in',
    min: 4,
    max: 14,
    builtInMin: 0,
    builtInMax: null,
    minExclusive: true,
  },
  jointSpacingFt: {
    label: 'Joint spacing',
    unit: 'ft',
    min: 8,
    max: 20,
    builtInMin: 0,
    builtInMax: null,
    minExclusive: true,
  },

  // ── Results tab (thermal model) ───────────────────────────────────────────
  heatOfHydrationJkg: {
    label: 'Heat of hydration Hu',
    unit: 'J/kg',
    min: null,
    max: null,
    builtInMin: 0,
    builtInMax: null,
  },
  cementContentKgM3: {
    label: 'Cement content',
    unit: 'kg/m³',
    min: null,
    max: null,
    builtInMin: 0,
    builtInMax: null,
  },

  // ── Project Info tab ──────────────────────────────────────────────────────
  deliveryTempF: {
    label: 'Concrete temperature at placement',
    unit: '°F',
    min: 32,
    max: 110,
    builtInMin: null,
    builtInMax: null,
  },
} satisfies Record<string, InputLimit>;

export type LimitKey = keyof typeof INPUT_LIMITS;
