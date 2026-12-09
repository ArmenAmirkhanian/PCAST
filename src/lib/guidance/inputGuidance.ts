/**
 * In-tool guidance for engineering inputs: what each input means, where a
 * contractor normally gets the value, what a reasonable range is, and whether
 * it should be left at its default. Shown by FieldHelp.svelte and the
 * "Typical values reference" panel on the Analysis tab.
 *
 * Every number here must trace to a reference cited beside it. Typical ranges
 * are guidance only and never block a run; the hard limits that do block live
 * in ./limits.ts.
 */

export interface InputGuidance {
  /** What the input is, in plain language. */
  meaning: string;
  /** Where a contractor or designer normally gets the value. */
  source: string;
  /** Reasonable range / typical values, with the reference. Optional. */
  typical?: string;
  /** True when field users should leave the default unless they have test data. */
  leaveAtDefault?: boolean;
}

export const INPUT_GUIDANCE = {
  // ── Analysis tab ──────────────────────────────────────────────────────────
  setHour: {
    meaning:
      'Hour after placement at which the concrete reaches final set (ASTM C403). The slab is ' +
      'taken as stress-free at this hour; stress, creep and tensile strength are counted from it.',
    source:
      'Filled in automatically from the cement system and concrete placement temperature. ' +
      'Replace it with a measured value (ASTM C403) or a supplier value if you have one.',
    typical:
      'Earlier in hot weather, later in cold weather or with fly ash or slag. The default ' +
      'already accounts for both.',
  },
  matureModulusPsi: {
    meaning:
      'Elastic modulus of the fully hydrated concrete. The model scales it down at early ages by ' +
      'the degree of hydration, so enter the mature value, not an early-age value.',
    source:
      'A lab test (ASTM C469) if one was run on the mix; otherwise leave the default or estimate ' +
      'from the specified compressive strength with ACI 318: E = 57,000·√f′c (psi).',
    typical:
      'The ACI 318 estimate gives about 3,100,000 psi at f′c = 3,000 psi and 4,400,000 psi at ' +
      'f′c = 6,000 psi. Default 4,500,000 psi.',
    leaveAtDefault: true,
  },
  poissonRatio: {
    meaning: 'Ratio of lateral to axial strain of the hardened concrete.',
    source: 'Rarely measured for paving projects (ASTM C469 if it is). Leave at the default.',
    typical: '0.15 to 0.20 for normal-weight concrete. Default 0.15.',
    leaveAtDefault: true,
  },
  cote: {
    meaning:
      'Coefficient of thermal expansion: how much the concrete expands or contracts per degree ' +
      'of temperature change. It sets how much strain each temperature drop produces, so it ' +
      'directly scales the thermal stress.',
    source:
      'An AASHTO T 336 test on the mix if one exists (some state DOTs publish values by ' +
      'aggregate source). Otherwise use the default. Coarse aggregate type has the largest ' +
      'effect; ask the aggregate supplier what rock type it is.',
    typical:
      'Concrete in general: 4.1 to 7.3 ×10⁻⁶ /°F (7.4 to 13 ×10⁻⁶ /°C). Concrete made with ' +
      'limestone aggregate is at the low end; siliceous aggregates (quartzite, sandstone, ' +
      'gravel) are at the high end (FHWA). Default 5.5 ×10⁻⁶ /°F.',
  },
  subgradeInput: {
    meaning:
      'Vertical support under the slab. The model needs the modulus of subgrade reaction k; a ' +
      'resilient modulus (MR) or CBR can be entered instead and is converted to k (AASHTO 1993).',
    source:
      'The project geotechnical report or pavement design. Enter whichever of k, MR or CBR it ' +
      'reports.',
    typical:
      'Concrete pavement thickness is relatively insensitive to k in typical ranges (ACPA EB204). ' +
      'See the typical values reference below for k by support type.',
  },
  kValue: {
    meaning:
      'Modulus of subgrade reaction: the pressure needed to push the supporting layer down by ' +
      'one unit of deflection.',
    source:
      'Geotechnical report or pavement design; measured by plate load test (AASHTO T 222). ' +
      'Use the value on top of the layer the slab sits on.',
    typical:
      'About 89 psi/in on clay, 145 psi/in on a sand-gravel subbase (FHWA-HRT-04-127, ' +
      'Table 31). Default 200 psi/in.',
  },
  subgradeMrPsi: {
    meaning: 'Resilient modulus of the subgrade soil. Converted to k as k = MR / 19.4 (AASHTO 1993).',
    source: 'Geotechnical report (AASHTO T 307 test, or the agency\'s design value).',
  },
  subgradeCbr: {
    meaning:
      'California Bearing Ratio of the subgrade soil. Converted to MR = 1500 × CBR and then to k ' +
      '(AASHTO 1993).',
    source: 'Geotechnical report (AASHTO T 193).',
    typical: 'About 2 to 8 for clays and 70 to 90 for crushed stone (ACPA EB204).',
  },
  frictionCoefficient: {
    meaning:
      'Coefficient of friction between the slab and the base (dimensionless): the restraint ' +
      'the base exerts on the slab as it shrinks and slides. Higher friction means more tensile ' +
      'stress from a uniform temperature drop. The tool converts it to a restraint stiffness ' +
      'from the slab weight, with friction fully mobilized at 0.02 in of slip.',
    source:
      'Not normally measured on a project. The tool assumes an unbound granular base, so leave ' +
      'the default.',
    typical:
      'The default 1.5 is the value ACPA EB204 (Table 10) gives for an unstabilized granular ' +
      'subbase. See the typical values reference below for other subbase types.',
    leaveAtDefault: true,
  },
  sawcutNormalized: {
    meaning: 'Saw-cut depth as a fraction of slab thickness (a/h).',
    source: 'Project specifications or the sawing plan.',
    typical:
      '0.25 (one-quarter depth, common for conventional saws) or 0.33 (one-third depth, often ' +
      'specified on stabilized bases or for longitudinal joints).',
  },
  creepA1: {
    meaning: 'Multiplier on the creep compliance. 1 uses the model as calibrated.',
    source: 'Research parameter. Leave at the default unless you have creep test data.',
    leaveAtDefault: true,
  },
  creepModel: {
    meaning: 'How the age-dependent stiffness feeds the creep calculation.',
    source: 'Research option. Leave on the default (Hydration E(t)).',
    leaveAtDefault: true,
  },
  agingCoefficient: {
    meaning: 'Trost/Bažant aging coefficient for the age-adjusted effective modulus method.',
    source: 'Research parameter. Leave at the default.',
    typical: '0.6 to 0.9; 0.8 typical. χ = 1 gives the standard effective modulus method.',
    leaveAtDefault: true,
  },
  cebFipS: {
    meaning: 'CEB-FIP / Eurocode 2 cement-hardening coefficient.',
    source: 'Research parameter. Leave at the default (Normal).',
    leaveAtDefault: true,
  },

  // ── Materials tab ─────────────────────────────────────────────────────────
  waterCementRatio: {
    meaning: 'Water to cementitious materials ratio by mass.',
    source: 'The approved mix design submittal.',
    typical:
      'The hydration model is calibrated for 0.37 to 0.45 only, and values outside that range ' +
      'cannot be run.',
  },
  fc28Psi: {
    meaning:
      '28-day compressive strength. It is scaled to each hour by the degree of hydration and ' +
      'converted to tensile strength, the capacity the cracking check compares stress against.',
    source:
      'The mix design submittal (average strength from trial batches) or, failing that, the ' +
      'specified strength. Leave blank to use the KIC-based strength estimate.',
  },
  strengthCurve: {
    meaning: 'Measured compressive strength at three or more ages.',
    source: 'Cylinder breaks from trial batches or the mix design submittal.',
    typical: 'Strength cannot decrease with age; each age may be entered once.',
  },
  tensileCoeff: {
    meaning: 'C in f_t = C·√f′c (psi), the conversion from compressive to tensile strength.',
    source: 'Choose a preset unless you have flexural or splitting tests on the mix.',
    typical:
      '7.5 gives the modulus of rupture (ACI 318); 6.7 gives the splitting tensile strength.',
  },

  // ── Slab Layout tab ───────────────────────────────────────────────────────
  thickness: {
    meaning: 'Concrete slab thickness.',
    source: 'Plans and typical section.',
  },
  jointSpacing: {
    meaning: 'Panel length between the transverse joints being analyzed.',
    source: 'Joint layout plan.',
  },

  // ── Results tab ───────────────────────────────────────────────────────────
  heatOfHydration: {
    meaning: 'Total heat the cementitious materials release on full hydration.',
    source: 'Leave the default unless the cement supplier provides a value.',
    typical: 'Default 375,000 J/kg (Type I/II cement).',
    leaveAtDefault: true,
  },
  cementContent: {
    meaning: 'Mass of cementitious material per unit volume of concrete.',
    source: 'The approved mix design submittal.',
  },

  // ── Project Info tab ──────────────────────────────────────────────────────
  deliveryTemp: {
    meaning: 'Temperature of the fresh concrete as placed.',
    source: 'Measured at discharge (ASTM C1064), or the expected value from the ready-mix supplier.',
  },
} satisfies Record<string, InputGuidance>;

export type GuidanceKey = keyof typeof INPUT_GUIDANCE;

// ---------------------------------------------------------------------------
// Typical-value tables (Analysis tab reference panel and pick lists)
// ---------------------------------------------------------------------------

export const MPA_PER_M_PER_PCI = 0.271447;

/**
 * Support k-values used in the FHWA/PCA aggregate-interlock experiments,
 * FHWA-HRT-04-127 (HIPERPAV II Technical Appendices, 2006), Appendix B,
 * Table 31. Published in MPa/m; psi/in is derived.
 */
export const K_VALUE_PRESETS: { id: string; label: string; mpaPerM: number; inScope: boolean }[] = [
  { id: 'clay', label: 'Clay subgrade', mpaPerM: 24.2, inScope: true },
  { id: 'sand-gravel', label: 'Sand-gravel subbase', mpaPerM: 39.4, inScope: true },
  { id: 'ctb', label: 'Cement-treated subbase', mpaPerM: 122.7, inScope: false },
];

export function presetKPci(mpaPerM: number): number {
  return Math.round(mpaPerM / MPA_PER_M_PER_PCI);
}

export const K_VALUE_REFERENCE =
  'FHWA-HRT-04-127, Computer-Based Guidelines for Concrete Pavements, Vol. III, Appendix B, Table 31.';

/**
 * ACPA EB204P (2007), Subgrades and Subbases for Concrete Pavements, Table 10,
 * "Coefficient of Friction for Various Subbase Materials". Reproduced as
 * printed: the values are dimensionless coefficients of friction.
 */
export const FRICTION_REFERENCE_TABLE: { subbase: string; coefficient: number }[] = [
  { subbase: 'Natural subgrade', coefficient: 1.0 },
  { subbase: 'Chemically-modified clay soil', coefficient: 1.5 },
  { subbase: 'Unstabilized granular subbase', coefficient: 1.5 },
  { subbase: 'Bituminous surface treatment', coefficient: 3.0 },
  { subbase: 'Unstabilized crushed stone subbase', coefficient: 6.0 },
  { subbase: 'Asphalt-treated subbase (smooth)', coefficient: 6.0 },
  { subbase: 'Cement-treated subbase', coefficient: 10.0 },
  { subbase: 'Asphalt-treated subbase (rough)', coefficient: 15.0 },
  { subbase: 'Asphalt-treated open-graded subbase', coefficient: 15.0 },
  { subbase: 'Cement-treated open-graded subbase', coefficient: 15.0 },
  { subbase: 'Lean concrete subbase (econocrete)', coefficient: 15.0 },
];

export const FRICTION_REFERENCE =
  'ACPA EB204P, Subgrades and Subbases for Concrete Pavements (2007), Table 10.';

/**
 * ACPA EB204P (2007), Table 11, "Alternatives for Reducing Friction or Bond
 * Between Concrete Pavement and Stabilized Subbase Materials" (condensed).
 * EB204 gives no friction values for bond breakers.
 */
export const BOND_BREAKER_TABLE: { material: string; comment: string }[] = [
  { material: 'Curing compound', comment: 'Two coats of white-pigmented wax-based compound works well.' },
  { material: 'Sand', comment: 'Dusting about 12 lb/yd² (5.5 kg/m²) works well.' },
  { material: 'Bladed fines', comment: 'Recycled jobsite material works well as a thin layer.' },
  { material: 'Asphalt emulsion', comment: 'Works well on smoother subbase surfaces. Must be an even coating.' },
  { material: 'Non-woven geotextile', comment: 'Works well for CTB and LCB. Must be 0.2 in. (5 mm) thick, fastened to the surface.' },
  { material: 'Polyethylene sheets', comment: 'Works well but difficult to use when windy; could pose a traffic hazard in urban areas.' },
  { material: 'Tar paper', comment: 'Debonding medium directly over shrinkage cracks in the subbase. Not for the entire subbase area.' },
  { material: 'Choker stone', comment: 'Stabilized open-graded materials only: chip-size material to fill near-surface voids.' },
];

export const BOND_BREAKER_REFERENCE = 'ACPA EB204P (2007), Table 11 (condensed).';

/**
 * Typical CTE of the concrete constituents, FHWA "Thermal Coefficient of
 * Portland Cement Concrete" (FHWA pavement research pages), table "Typical α
 * ranges for common PCC components". These are AGGREGATE values, not
 * concrete values; concrete falls between the aggregate and the cement paste.
 */
export const CTE_COMPONENT_TABLE: { component: string; perC: string; perF: string }[] = [
  { component: 'Granite', perC: '7–9', perF: '4–5' },
  { component: 'Basalt', perC: '6–8', perF: '3.3–4.4' },
  { component: 'Limestone', perC: '6', perF: '3.3' },
  { component: 'Dolomite', perC: '7–10', perF: '4–5.5' },
  { component: 'Sandstone', perC: '11–12', perF: '6.1–6.7' },
  { component: 'Quartzite', perC: '11–13', perF: '6.1–7.2' },
  { component: 'Marble', perC: '4–7', perF: '2.2–4' },
  { component: 'Cement paste (saturated)', perC: '18–20', perF: '10–11' },
  { component: 'Concrete (general)', perC: '7.4–13', perF: '4.1–7.3' },
];

export const CTE_REFERENCE =
  'FHWA, Thermal Coefficient of Portland Cement Concrete (pavement research pages), "Typical α ranges for common PCC components".';
