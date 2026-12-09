/**
 * Types for the Stress & Creep Analysis Module
 *
 * Converted from VBA macros: CreepModule + BeamModule (PCAST spreadsheet).
 * The model uses a rate-type creep formulation via Riesz transformation
 * matrices (B and B⁻¹) applied to a Winkler-foundation beam analysis of a
 * concrete slab panel with a transverse joint.
 */

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

/** Slab material and geometry properties */
export interface SlabProperties {
  /** Slab thickness (in) */
  thickness: number;
  /** Poisson's ratio (dimensionless) */
  poissonRatio: number;
  /** Coefficient of thermal expansion (1/°F) */
  cote: number;
  /** Modulus of subgrade reaction (psi/in) */
  kValue: number;
  /** Joint spacing (ft) – converted to inches internally */
  jointSpacingFt: number;
  /**
   * Horizontal slab–base restraint STIFFNESS k_h (psi/in): shear stress per
   * unit slip. Despite the historical field name this is not the dimensionless
   * friction coefficient μ the user enters — `buildStressInput` converts μ to
   * k_h (see friction.ts) before the model runs.
   */
  frictionCoefficient: number;
}

/**
 * Joint stiffness properties.
 * Stiffness values are per unit elastic modulus so the ratio scales with E.
 * Set to 0 for a fully open (free) joint; large values approach a rigid joint.
 */
export interface JointProperties {
  /** Normal (translational) stiffness / E (dimensionless) */
  normalStiffnessOverE: number;
  /** Rotational stiffness / E (dimensionless) */
  rotationalStiffnessOverE: number;
  /** ft – dimensionless SIF geometry function for axial (normal) loading (P2 in VBA) */
  axialSifCoeff: number;
  /** fb – dimensionless SIF geometry function for bending loading (P1 in VBA) */
  bendingSifCoeff: number;
}

/**
 * Aging-modulus model that supplies E(tʹ) to the creep compliance kernel.
 *
 * All three are bounded and strictly positive for every loading age tʹ > 0
 * (they decay to zero only as tʹ → 0), so none reproduce the negative-modulus
 * pathology of the old logarithmic placeholder.
 *
 *  • 'hydration' – uses the model's own per-hour stiffness
 *                  E(tʹ) = E_mature · α(tʹ)/α_u, i.e. the SAME modulus the beam
 *                  analysis sees. Most internally consistent; needs no extra
 *                  inputs. Default.
 *  • 'cebFip'    – CEB-FIP MC90 / Eurocode 2 closed form
 *                  β_cc(tʹ) = exp{ s·[1 − √(28/tʹ_days)] },  E(tʹ) = √β_cc · E₂₈.
 *                  Needs only the cement-type coefficient s.
 *  • 'aemm'      – Age-Adjusted Effective Modulus shortcut (Trost / Bažant):
 *                  the hydration modulus with the creep coefficient down-weighted
 *                  by the aging coefficient χ, J = (1 + χ·φ)/E_hydration(tʹ).
 *                  χ = 1 recovers the standard effective-modulus kernel.
 *
 * Note: E(tʹ) always cancels out of the pseudo-load transform (see creep.ts),
 * so 'hydration' and 'cebFip' — which share the same φ shape and χ = 1 —
 * produce IDENTICAL creep-adjusted stress; only χ (via 'aemm') or a change to
 * φ's own shape parameters (a1, a2Scale, a2Rate) changes the result. Distinct
 * E(tʹ) profiles matter only if they also feed the elastic beam solve, which
 * 'cebFip' deliberately does not.
 */
export type CreepModel = 'hydration' | 'cebFip' | 'aemm';

/** CEB-FIP / EC2 cement-type strength-gain coefficient s. */
export type CebFipCement = 'rapid' | 'normal' | 'slow';

/**
 * Parameters for the rate-type creep model.
 *
 * Compliance kernel (lower-triangular, scale-invariant — see creep.ts):
 *   J(t, tʹ) = [1 + χ·φ(t, tʹ)] / E(tʹ)
 *   φ(t, tʹ) = a1·(1 − e^{−(t−tʹ)/a2(tʹ)}),   a2(tʹ) = a2Scale · e^{tʹ · a2Rate}
 * where E(tʹ) is the bounded aging modulus chosen by `creepModel` and χ is the
 * aging coefficient (1 for the 'hydration'/'cebFip' kernels, `agingCoefficient`
 * for 'aemm').
 */
export interface CreepModelParams {
  /** Creep coefficient multiplier (a1 in VBA, default 1) */
  a1: number;
  /** Creep time-constant pre-exponential factor (default 15) */
  a2Scale: number;
  /** Creep time-constant exponential rate (default 0.0072) */
  a2Rate: number;
  /** Which bounded aging-modulus model feeds the compliance (default 'hydration'). */
  creepModel: CreepModel;
  /**
   * Aging coefficient χ for the 'aemm' model (Trost / Bažant, ≈0.6–0.9; 0.8
   * typical). Ignored by the 'hydration' and 'cebFip' kernels (which use χ = 1).
   */
  agingCoefficient: number;
  /**
   * CEB-FIP / EC2 cement-type coefficient s for the 'cebFip' model
   * (rapid-hardening 0.20, normal 0.25, slow 0.38). Ignored by other models.
   */
  cebFipS: number;
}

/** Per-hour input data required by the stress model */
export interface HourlyInput {
  /** Hours after placement (= concrete age, h; 0 = placement) */
  hour: number;
  /** Elastic modulus at this hour (psi) from the hydration model */
  elasticModulus: number;
  /** Uniform temperature change ΔT_c (°F) – average through slab thickness */
  uniformTempChange: number;
  /** Temperature gradient ΔT_g (°F) – top minus bottom surface */
  gradientTempChange: number;
  /**
   * Concrete tensile strength at this hour (psi) from the maturity model — the
   * cracking capacity the creep-adjusted tensile demand is checked against.
   *
   * When the demand reaches this value while the slab is still continuous (i.e.
   * before the saw-cut), a natural crack forms: the slab stops being modeled
   * as an infinite panel and becomes a cracked finite panel from that hour on
   * (see `SlabRegime` and `CrackingAssessment`).
   *
   * Omitted or ≤ 0 ⇒ no capacity known for that hour, so the natural-cracking
   * check is skipped there.
   */
  tensileStrength?: number;
  /**
   * Fracture toughness K_IC at this hour (psi·√in) from the maturity model —
   * the capacity the creep-adjusted Mode-I stress intensity at the saw-cut tip
   * is checked against. When K_I reaches it after the saw-cut, the joint cracks
   * through and becomes a free (working) joint (`SlabRegime` = 'activated').
   *
   * Omitted or ≤ 0 ⇒ the joint-activation check is skipped at that hour and the
   * saw-cut ligament stays intact.
   */
  fractureToughness?: number;
}

/** Full input bundle for the stress & creep runner */
export interface StressModelInput {
  /**
   * Index of the first hour to analyze (set time, n0 in VBA).
   * Typically the concrete set time from the hydration model.
   */
  startHour: number;
  /** Last hour to analyze, hours after placement (nf in VBA) */
  endHour?: number;
  slab: SlabProperties;
  /**
   * Hours after placement (same count as `hourlyInputs[].hour`) at which the
   * transverse saw-cut joint is created.
   *
   * For hours BEFORE this the panel is continuous — no joint and no free edge —
   * so it is modeled as an infinite slab: thermal actions are fully restrained
   * (maximum curling/axial stress) and the Mode-I stress intensity KI = 0. At
   * and after this hour the joint exists (free edge + sawcut compliance) and the
   * finite-panel beam-on-foundation analysis applies.
   *
   * The infinite-slab idealization only holds while the section is intact: if
   * `hourlyInputs[].tensileStrength` is supplied and the creep-adjusted demand
   * reaches it first, the slab cracks naturally at that hour and is finite from
   * then on (`CrackingAssessment.verdict = 'crackedBeforeSawCut'`).
   *
   * Omitted ⇒ the joint is treated as present for the whole window (legacy
   * behavior; matches a slab that was already jointed before the analysis
   * begins).
   */
  sawCutHour?: number;
  /**
   * Normalized sawcut depth α = sawcutDepth / slabThickness (dimensionless, 0–1).
   * When provided the joint stiffness and stress-intensity coefficients are
   * computed from fracture-mechanics integrals (joint.ts).  Takes precedence
   * over the manual `joint` override below.
   */
  sawcutNormalized?: number;
  /**
   * Manual joint property override.
   * Used only when `sawcutNormalized` is not provided.
   * Defaults to a free (open) joint when both are omitted.
   */
  joint?: Partial<JointProperties>;
  /** Creep model parameters – defaults applied when omitted */
  creep?: Partial<CreepModelParams>;
  /**
   * Per-hour data array.
   * Must contain one entry for each hour from startHour to endHour (inclusive).
   */
  hourlyInputs: HourlyInput[];
}

// ---------------------------------------------------------------------------
// Outputs
// ---------------------------------------------------------------------------

/**
 * Restraint regime that produced an hour's result.
 *
 *  • 'continuous' – no transverse discontinuity yet (before the saw-cut and
 *                   before any natural crack). Modeled as an infinite slab:
 *                   thermal actions at their fully-restrained maxima, KI = 0.
 *  • 'jointed'    – the saw-cut has been made but the ligament below it is
 *                   intact: a finite panel whose ends are springs with the
 *                   notch's fracture-mechanics compliance. A notch of ordinary
 *                   depth is nearly rigid, so this regime relieves little until
 *                   the joint activates.
 *  • 'activated'  – the crack has run from the saw-cut through the ligament
 *                   (K_I reached K_IC): the joint is a free edge, axial
 *                   restraint drops to base friction over the panel, curling to
 *                   the Bradbury free-edge value, and K_I = 0. Permanent.
 *  • 'cracked'    – a natural (uncontrolled) full-depth crack has formed because
 *                   the tensile demand reached the tensile strength while the
 *                   slab was still continuous. The crack is a free edge with no
 *                   ligament left to transfer force, so axial restraint drops to
 *                   base friction over the panel and KI = 0 (there is no crack
 *                   tip inside the section any more). Once cracked the slab stays
 *                   cracked for the rest of the window — a later saw-cut cannot
 *                   undo it.
 */
export type SlabRegime = 'continuous' | 'jointed' | 'activated' | 'cracked';

/** Elastic (time-independent) stress results for one hour */
export interface HourlyStressResult {
  hour: number;
  elasticModulus: number;
  /** Radius of relative stiffness, ℓ (in) */
  radiusOfRelativeStiffness: number;
  /**
   * Fully restraining thermal normal force for this hour's load increment, per
   * unit width (lb/in). Positive = compression (warming).
   */
  normalForce: number;
  /**
   * Fully restraining thermal moment for this hour's load increment, per unit
   * width (lb·in/in). Positive = tension at the top fibre (top cooler).
   */
  temperatureMoment: number;
  /** Joint normal force for this hour's increment (lb/in), same sign as normalForce */
  jointNormalForce: number;
  /** Joint moment for this hour's increment divided by slab thickness (lb/in) */
  jointMomentPerH: number;
  /**
   * Mode-I stress intensity factor KI at the saw-cut tip (psi·in^0.5) for this
   * hour's increment, including `releaseKI`. Positive = opening.
   */
  stressIntensityKI: number;
  /**
   * Bending stress at the TOP fibre at mid-panel (psi, tension +), including
   * `releaseBendingStress`. The bottom fibre carries the opposite sign. A
   * positive gradient (top warmer) gives a negative value: top compression.
   */
  bendingStress: number;
  /**
   * Normal (axial) stress at slab mid-plane (psi, tension +), including
   * `releaseNormalStress`.
   */
  normalStress: number;
  /** Total stress = normal + signed bending (psi) — equals stressTop */
  totalStress: number;
  // --- Signed extreme-fiber stresses (explanation §23.3 / §30.3) ----------
  /** Top-fiber stress = normalStress + bendingStress (psi, tension +) */
  stressTop: number;
  /** Bottom-fiber stress = normalStress − bendingStress (psi, tension +) */
  stressBottom: number;
  /** Most tensile of the two faces this hour = max(stressTop, stressBottom) */
  maxTensileStress: number;
  // --- Diagnostics (explanation §30.11) -----------------------------------
  /** Pseudo-uniform temperature DTC* used this hour (°F) — post B⁻¹ */
  pseudoUniformTemp: number;
  /** Pseudo-gradient temperature ΔT_g* used this hour (°F) — post B⁻¹ */
  pseudoGradientTemp: number;
  /** Bradbury finite-length factor C = edgeBendingFactor(L/ℓ) for a free-ended panel */
  edgeBendingFactor: number;
  /**
   * Share of the fully restrained axial stress this hour's regime develops at
   * mid-panel (1 = continuous slab with friction; ≈ 0 = short free-ended panel).
   */
  axialRestraint: number;
  /** Same for curling (1 = continuous; Bradbury C = free-ended panel). */
  bendingRestraint: number;
  /**
   * Stress redistributed at this hour because the restraint regime changed
   * (saw-cut, natural crack or joint activation): the part of `normalStress` /
   * `bendingStress` / `stressIntensityKI` that carries the previously
   * accumulated stress across to the new structure. Zero in every other hour.
   */
  releaseNormalStress: number;
  releaseBendingStress: number;
  releaseKI: number;
  /** Always true; retained for consumers of earlier versions. */
  solverOk: boolean;
  /** Restraint regime this row was solved in (see `SlabRegime`) */
  regime: SlabRegime;
}

/** Creep-adjusted result for one hour (post B-matrix transformation) */
export interface CreepStressResult {
  hour: number;
  /** Creep-adjusted stress intensity factor (psi·in^0.5) */
  creepKI: number;
  /** Creep-adjusted total stress (psi) — B applied to totalStress history */
  creepTotalStress: number;
  /** Creep-adjusted top-fiber stress (psi) — B applied to stressTop history */
  creepStressTop: number;
  /** Creep-adjusted bottom-fiber stress (psi) — B applied to stressBottom history */
  creepStressBottom: number;
  /** Most tensile creep-adjusted face = max(creepStressTop, creepStressBottom) */
  creepMaxTensile: number;
  // --- Cracking check (explanation §stressCreepTheory) ---------------------
  /** Tensile capacity used at this hour (psi); 0 when no strength was supplied */
  tensileStrength: number;
  /**
   * creepMaxTensile / tensileStrength for this hour (0 when no strength was
   * supplied). ≥ 1 means the section has reached its capacity. At the hour a
   * natural crack forms this is the *relieved* (post-crack) ratio — the demand
   * that triggered the crack is `CrackingAssessment.crackDemand`.
   */
  demandCapacityRatio: number;
  /** Fracture toughness K_IC used at this hour (psi·√in); 0 when none was supplied */
  fractureToughness: number;
  /**
   * creepKI / fractureToughness (0 when no toughness was supplied). Reaching 1
   * while the saw-cut ligament is intact activates the joint; at that hour the
   * value shown is the post-activation one (0).
   */
  toughnessRatio: number;
  /** True from the natural-crack hour onward (the slab carries a crack) */
  cracked: boolean;
}

/** Outcome of the saw-cut timing check. */
export type SawCutVerdict =
  /** Saw-cut timing is adequate: no natural crack before the cut. */
  | 'ok'
  /** The slab reached its tensile strength and cracked before the saw-cut. */
  | 'crackedBeforeSawCut'
  /** No tensile-strength data supplied — the cracking check could not run. */
  | 'noStrengthData'
  /** No pre-cut window to assess (no saw-cut hour, or it precedes the set time). */
  | 'jointedThroughout';

/**
 * Whether the slab cracks on its own before the proposed saw-cut — the question
 * the tool exists to answer.
 *
 * A natural crack is declared at the first hour where the creep-adjusted tensile
 * demand (`creepMaxTensile`) reaches the tensile strength while the slab is still
 * continuous. From that hour the slab is no longer modeled as an infinite panel
 * (see `SlabRegime` = 'cracked').
 */
export interface CrackingAssessment {
  /** Verdict on the proposed saw-cut time */
  verdict: SawCutVerdict;
  /** Saw-cut hour the verdict was formed against (echo of the input) */
  sawCutHour?: number;
  /** Hour at which the natural crack forms; undefined = no crack in the window */
  naturalCrackHour?: number;
  /** Creep-adjusted tensile demand that triggered the crack (psi) */
  crackDemand?: number;
  /** Tensile strength at the crack hour (psi) */
  crackStrength?: number;
  /**
   * Hour at which the saw-cut joint cracks through (creep-adjusted K_I reached
   * K_IC) and starts working as a free joint; undefined = the ligament is still
   * intact at the end of the window, or no K_IC / notch was supplied.
   */
  jointActivationHour?: number;
  /** Creep-adjusted K_I that activated the joint (psi·√in) */
  activationKI?: number;
  /** Fracture toughness K_IC at the activation hour (psi·√in) */
  activationToughness?: number;
  /** Peak demand/capacity ratio reached while the slab was continuous (pre-cut) */
  preCutPeakRatio?: number;
  /** Hour of `preCutPeakRatio` */
  preCutPeakRatioHour?: number;
  /**
   * Hours where the demand still reaches the strength after a joint or crack has
   * relieved the slab. These indicate further (secondary) cracking that the
   * single-crack model does not subdivide the panel for.
   */
  exceedanceHoursAfterRelief: number[];
}

/** Full output of the stress & creep model */
export interface StressOutput {
  /** Elastic results, one entry per hour */
  hourlyResults: HourlyStressResult[];
  /** Creep-adjusted results (B-matrix applied to elastic stresses) */
  creepResults: CreepStressResult[];
  /** Natural-cracking / saw-cut-timing assessment */
  cracking: CrackingAssessment;
  /** Non-fatal diagnostics raised during the run (singular hours, etc.) */
  warnings: string[];
}
