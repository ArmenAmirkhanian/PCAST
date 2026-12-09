/**
 * Main runner for the stress & creep analysis.
 *
 * Workflow:
 *   1. Build the creep compliance matrix J and the pseudo-load operator B⁻¹
 *      (creep.ts)
 *   2. Apply B⁻¹ to the temperature load histories → pseudo-temperature
 *      histories. Each pseudo-temperature is the load whose *elastic* response
 *      at that hour's own modulus is the hour's stress increment.
 *   3. March hour by hour. For each hour: the fully-restrained stress
 *      increments, scaled by the restraint fractions of the hour's regime
 *      (continuous / jointed / cracked / activated), are added to the running
 *      totals — the creep-adjusted stresses. The totals are then checked:
 *        • continuous slab: tensile demand ≥ tensile strength → natural crack
 *        • saw-cut joint:   K_I ≥ K_IC → the joint cracks through (activates)
 *      Either event, like the saw-cut itself, changes the restraint regime.
 *   4. Assemble the cracking / saw-cut-timing assessment.
 *
 * Regime changes release stress
 * -----------------------------
 * The hourly entries are stress *increments*, so a regime change must do more
 * than change how later increments are computed: the stress already built up
 * under the old restraint has to be redistributed to what the new, more
 * compliant structure can hold. At the hour a regime changes, a release
 * increment (R_new/R_old − 1)·σ_accumulated is added for the axial and the
 * bending part separately, R being the regime's restraint fraction at that
 * hour's modulus. For an elastic, non-aging slab this reproduces exactly the
 * stress the new structure would carry under the whole load history; with
 * creep it is an instantaneous elastic unloading, and the creep recovery that
 * follows an unloading is neglected.
 *
 * Sign conventions
 * ----------------
 *   • stress: tension positive
 *   • ΔT_c: positive = warming (compression when restrained)
 *   • ΔT_g: top minus bottom; positive = top warmer → top fibre in compression,
 *     bottom in tension, and the top saw-cut notch closing (K_I < 0)
 *
 * Poisson convention (interior, biaxial)
 * --------------------------------------
 * The slab is analysed as a plate strip whose transverse strain and curvature
 * are restrained: stiffnesses use E′ = E/(1−ν²) and the free thermal strain and
 * curvature are (1+ν)·α·ΔT, so the fully restrained stresses are
 * E·α·ΔT_c/(1−ν) (axial) and E·α·ΔT_g/[2(1−ν)] (curling) — Westergaard's
 * interior values.
 */

import { buildCreepCompliance, buildPseudoLoadOperator, DEFAULT_CREEP_PARAMS } from './creep';
import {
  radiusOfRelativeStiffness,
  computeBeamRotation,
  frictionRestraint,
  edgeBendingFactor,
} from './beam';
import { computeJointCoefficients } from './joint';
import { lowerTriMatVec } from './linalg';
import type {
  StressModelInput,
  StressOutput,
  HourlyStressResult,
  CreepStressResult,
  CrackingAssessment,
  SawCutVerdict,
  SlabRegime,
  JointProperties,
} from './types';

// ---------------------------------------------------------------------------
// Default joint properties (free joint: no translational or rotational restraint)
// ---------------------------------------------------------------------------

const DEFAULT_JOINT: Required<JointProperties> = {
  normalStiffnessOverE: 0,
  rotationalStiffnessOverE: 0,
  axialSifCoeff: 0,
  bendingSifCoeff: 0,
};

// ---------------------------------------------------------------------------
// Main runner
// ---------------------------------------------------------------------------

/**
 * Run the full stress & creep analysis.
 *
 * @param input  StressModelInput bundle
 * @returns      Elastic hourly results + creep-adjusted results
 */
export function runStressModel(input: StressModelInput): StressOutput {
  const { startHour, hourlyInputs } = input;
  const endHour = input.endHour ?? 72;
  const nt = endHour - startHour + 1;

  if (hourlyInputs.length !== nt) {
    throw new RangeError(
      `hourlyInputs has ${hourlyInputs.length} entries but startHour=${startHour} to endHour=${endHour} requires ${nt}`,
    );
  }

  // Hour-alignment check (explanation §30.9): row i must be hour startHour + i,
  // otherwise the creep transformation matrices (built on the assumed grid) and
  // the load histories refer to mismatched times.
  for (let i = 0; i < nt; i++) {
    if (hourlyInputs[i].hour !== startHour + i) {
      throw new RangeError(
        `hourlyInputs[${i}].hour is ${hourlyInputs[i].hour} but must equal startHour + ${i} = ${startHour + i}`,
      );
    }
  }

  const warnings: string[] = [];

  const slab = input.slab;

  // Written as !(x > 0) so that NaN is refused too, not just ≤ 0.
  if (!(slab.thickness > 0)) throw new RangeError('slab.thickness must be positive');
  if (!(slab.kValue > 0))    throw new RangeError('slab.kValue must be positive');
  if (!(slab.poissonRatio >= 0 && slab.poissonRatio < 0.5)) {
    throw new RangeError('slab.poissonRatio must be in [0, 0.5)');
  }
  if (!(slab.jointSpacingFt > 0)) throw new RangeError('slab.jointSpacingFt must be positive');
  if (!(slab.frictionCoefficient >= 0)) {
    throw new RangeError('slab.frictionCoefficient must be ≥ 0');
  }
  if (!Number.isFinite(slab.cote)) throw new RangeError('slab.cote must be a finite number');
  for (const r of hourlyInputs) {
    if (
      !Number.isFinite(r.elasticModulus) ||
      !Number.isFinite(r.uniformTempChange) ||
      !Number.isFinite(r.gradientTempChange)
    ) {
      throw new RangeError(
        `hourlyInputs at ${r.hour} h after placement has a non-finite modulus or temperature change`,
      );
    }
  }
  const creepParams = { ...DEFAULT_CREEP_PARAMS, ...(input.creep ?? {}) };

  const h         = slab.thickness;
  const nu        = slab.poissonRatio;
  const cote      = slab.cote;
  const k         = slab.kValue;
  const spaceJT   = slab.jointSpacingFt * 12;           // ft → in
  const kh        = slab.frictionCoefficient;
  const sawCutHour = input.sawCutHour;                  // joint-creation hour (undefined = jointed throughout)

  // -------------------------------------------------------------------------
  // Resolve joint geometry-dependent coefficients (constant across hours)
  // -------------------------------------------------------------------------
  // sawcutNormalized takes precedence over manually supplied joint overrides.
  // The compliance entries are  coeff / E  and are re-scaled each hour.

  let jointCoeffNormal = 0;
  let jointCoeffRotational = 0;
  let axialSifCoeff = 0;
  let bendingSifCoeff = 0;

  if (input.sawcutNormalized !== undefined) {
    const jc = computeJointCoefficients(input.sawcutNormalized, nu, h);
    jointCoeffNormal     = jc.normalCoeffOverE;
    jointCoeffRotational = jc.rotationalCoeffOverE;
    axialSifCoeff        = jc.axialSifCoeff;
    bendingSifCoeff      = jc.bendingSifCoeff;
  } else {
    const j: Required<JointProperties> = { ...DEFAULT_JOINT, ...(input.joint ?? {}) };
    jointCoeffNormal     = j.normalStiffnessOverE;
    jointCoeffRotational = j.rotationalStiffnessOverE;
    axialSifCoeff        = j.axialSifCoeff;
    bendingSifCoeff      = j.bendingSifCoeff;
  }

  // -------------------------------------------------------------------------
  // Step 1: Build creep compliance and Riesz transformation matrices
  // -------------------------------------------------------------------------

  // The 'hydration'/'aemm' creep models reuse the beam analysis' own per-hour
  // stiffness so the compliance kernel and the elastic solve share one E(t).
  const modulusByIndex = hourlyInputs.map(h => h.elasticModulus);
  const J    = buildCreepCompliance(startHour, nt, creepParams, modulusByIndex);
  const Binv = buildPseudoLoadOperator(J, startHour, nt, creepParams, modulusByIndex);
  // The second operator of the method, B, is a running sum (see creep.ts); the
  // march below carries it as running totals instead of a matrix product.

  // -------------------------------------------------------------------------
  // Step 2: Extract raw temperature histories and apply B⁻¹ (transformTemp)
  // -------------------------------------------------------------------------

  const rawUniform  = hourlyInputs.map(h => h.uniformTempChange);
  const rawGradient = hourlyInputs.map(h => h.gradientTempChange);

  const pseudoUniform  = lowerTriMatVec(Binv, rawUniform);
  const pseudoGradient = lowerTriMatVec(Binv, rawGradient);

  /**
   * Tensile capacity at index i (psi), 0 when none was supplied. Non-finite or
   * negative values are treated as "unknown" so a stray NaN cannot silently
   * declare a crack at the first hour.
   */
  const tensileStrengthAt = (i: number): number => {
    const s = hourlyInputs[i].tensileStrength;
    return typeof s === 'number' && Number.isFinite(s) && s > 0 ? s : 0;
  };

  /** Fracture toughness K_IC at index i (psi·√in), 0 when none was supplied. */
  const toughnessAt = (i: number): number => {
    const s = hourlyInputs[i].fractureToughness;
    return typeof s === 'number' && Number.isFinite(s) && s > 0 ? s : 0;
  };

  /** A notch exists for K_I to act on (a saw-cut depth or manual SIF coefficients). */
  const hasNotch = axialSifCoeff > 0 || bendingSifCoeff > 0;

  // -------------------------------------------------------------------------
  // Step 3a: Elastic analysis of one hour in a given restraint regime.
  // Pure with respect to the march below — it reads only the resolved slab
  // constants and hour i's loads, so the same hour can be re-solved in a
  // different regime when a check fires.
  // -------------------------------------------------------------------------

  interface HourSolve {
    /** Elastic row for the hour's own load increment (no release folded in yet). */
    result: HourlyStressResult;
    /** False before set (E ≤ 0): nothing was solved, nothing accumulates. */
    active: boolean;
    /** Share of the joint-face axial force / moment the joint transmits (0–1). */
    wt: number;
    wr: number;
  }

  function solveHour(i: number, regime: SlabRegime): HourSolve {
    const row = hourlyInputs[i];
    const E   = row.elasticModulus;

    if (E <= 0) {
      // Before concrete set – skip (zeros keep the histories aligned)
      return {
        result: zeroResult(row.hour, E, regime, pseudoUniform[i], pseudoGradient[i]),
        active: false,
        wt: 0,
        wr: 0,
      };
    }

    const El   = E / (1 - nu * nu);                     // plate (plane-strain) modulus E′
    const DTC2 = pseudoUniform[i];                      // uniform ΔT (pseudo)
    const dt2  = pseudoGradient[i];                     // gradient ΔT (pseudo), top − bottom

    const ell     = radiusOfRelativeStiffness(E, h, nu, k);
    const spaceND = spaceJT / ell;

    // Fully restrained thermal actions (interior/biaxial convention, tension +):
    //   axial:   σ₀ = −E′·ε₀,  ε₀ = (1+ν)·α·ΔT_c      ⇒ −E·α·ΔT_c/(1−ν)
    //   curling: σ₀ = −E·α·ΔT_g/[2(1−ν)] at the TOP fibre (top warmer ⇒ top
    //            compression); the bottom fibre carries the opposite sign.
    const eps0        = (1 + nu) * cote * DTC2;
    const normalForce = El * h * eps0;                  // restraint force, compression +
    const sigma0Axial = -El * eps0;
    const sigma0Bend  = (-E * cote * dt2) / (2 * (1 - nu));
    const momTemp     = (sigma0Bend * h * h) / 6;       // restraint moment, top-tension +

    const fric = frictionRestraint(kh, El, h, spaceJT); // free-ended panel on friction
    const C    = edgeBendingFactor(spaceND);            // Bradbury factor, free-ended panel

    // Restraint fractions: the share of the fully restrained stress that the
    // regime actually develops at mid-panel.
    let wt = 0;       // joint axial-force transfer (0 = free face, 1 = rigid)
    let wr = 0;       // joint moment transfer
    let rAxial: number;
    let rBend: number;

    if (regime === 'continuous') {
      // ---- Continuous (infinite) slab: joint not yet cut, section intact ----
      // No free edge and no joint: curling at the Bradbury C = 1 limit and axial
      // at complete friction restraint (the L → ∞ limit of the friction
      // solution; a frictionless interface carries no axial stress at any
      // length). These are the maxima the cracking check tests.
      rAxial = kh > 0 ? 1 : 0;
      rBend  = 1;
    } else if (regime === 'jointed') {
      // ---- Finite panel whose ends are saw-cut joints with an intact ligament
      // The ligament is a spring in series with the panel. Per DOF (normalized
      // opening u/h and rotation θ, both faces of the joint):
      //   panel end stiffness  K_p = (fully restraining force) / (free movement)
      //   joint stiffness      K_j = E / (compliance coefficient), 0 = free
      //   transfer fraction    w   = K_j / (K_p + K_j)
      // K_p is evaluated per unit load, so it is defined even in an hour whose
      // pseudo-temperature happens to be zero.
      const kPlateAxial = (El * h * h) / (2 * fric.endDisplacementPerStrain);
      const kPlateRot   = (k * ell ** 3) / (2 * h * computeBeamRotation(spaceND, 1));
      const kJointAxial = jointCoeffNormal > 1e-30 ? E / jointCoeffNormal : 0;
      const kJointRot   = jointCoeffRotational > 1e-30 ? E / jointCoeffRotational : 0;
      wt = kJointAxial / (kPlateAxial + kJointAxial);
      wr = kJointRot / (kPlateRot + kJointRot);

      // Mid-panel stress = free-ended panel + what the joint force/moment adds:
      //   axial:   (1−wt)·[friction share] + wt
      //   curling: C + (1−C)·wr    (free ends → Bradbury C; rigid joint → 1)
      rAxial = (1 - wt) * fric.restraintFraction + wt;
      rBend  = C + (1 - C) * wr;
    } else {
      // ---- Free-ended finite panel: 'cracked' (natural full-depth crack) or
      // 'activated' (the saw-cut joint has cracked through). Nothing is left to
      // transfer force across the discontinuity: axial restraint is whatever
      // base friction accumulates over the panel, curling is the Bradbury
      // free-edge value, and there is no crack tip left inside the section.
      rAxial = fric.restraintFraction;
      rBend  = C;
    }

    // "+ 0" turns a −0 product into +0 so that zero results read as plain 0.
    const stressC1 = rAxial * sigma0Axial + 0;
    const stressB  = rBend * sigma0Bend + 0;            // top-fibre bending stress

    // Joint reactions and the Mode-I stress intensity at the saw-cut tip.
    // K_I = √h·[σ_joint,axial·ft + σ_joint,bending·fb/6]: joint tension and
    // top-fibre tension both open a notch cut from the top surface.
    const forceJ = [wt * normalForce + 0, (wr * momTemp) / h + 0];
    const KI = Math.sqrt(h) *
      (wt * sigma0Axial * axialSifCoeff + (wr * sigma0Bend * bendingSifCoeff) / 6) + 0;

    const stressTop    = stressC1 + stressB;
    const stressBottom = stressC1 - stressB;

    return {
      result: {
        hour:                      row.hour,
        elasticModulus:            E,
        radiusOfRelativeStiffness: ell,
        normalForce,
        temperatureMoment:         momTemp,
        jointNormalForce:          forceJ[0],
        jointMomentPerH:           forceJ[1],
        stressIntensityKI:         KI,
        bendingStress:             stressB,
        normalStress:              stressC1,
        totalStress:               stressTop,
        stressTop,
        stressBottom,
        maxTensileStress:          Math.max(stressTop, stressBottom),
        pseudoUniformTemp:         DTC2,
        pseudoGradientTemp:        dt2,
        edgeBendingFactor:         C,
        axialRestraint:            rAxial,
        bendingRestraint:          rBend,
        releaseNormalStress:       0,
        releaseBendingStress:      0,
        releaseKI:                 0,
        solverOk:                  true,
        regime,
      },
      active: true,
      wt,
      wr,
    };
  }

  // -------------------------------------------------------------------------
  // Step 3b: March the hours — running totals (operator B), regime-change
  // releases, and the cracking / joint-activation checks
  // -------------------------------------------------------------------------

  const hourlyResults: HourlyStressResult[] = [];
  const creepResults: CreepStressResult[]   = [];

  // Creep-adjusted totals through the previous hour (B = running sum).
  let accAxial = 0;          // mid-panel axial stress
  let accBend  = 0;          // top-fibre bending stress
  let accKI    = 0;
  // Regime those totals were accumulated in (undefined until the first hour
  // with a positive modulus). A different regime at hour i triggers a release.
  let accRegime: SlabRegime | undefined;

  const ratio = (num: number, den: number): number =>
    Math.abs(den) > 1e-12 ? num / den : 0;

  /**
   * Hour i in `regime`: the hour's own increment plus, when the regime differs
   * from the one the totals were built in, the release increment that carries
   * the accumulated stress across to the new structure. Does not commit.
   */
  function buildRow(
    i: number,
    regime: SlabRegime,
    strength: number,
    toughness: number,
  ): { result: HourlyStressResult; creep: CreepStressResult; active: boolean } {
    const solved = solveHour(i, regime);
    const r = solved.result;

    if (solved.active && accRegime !== undefined && accRegime !== regime) {
      const old = solveHour(i, accRegime).result;
      // Accumulated stress expressed as fully-restrained-equivalent, then
      // re-scaled to what the new regime holds at this hour's stiffness.
      const fullAxial = ratio(accAxial, old.axialRestraint);
      const fullBend  = ratio(accBend, old.bendingRestraint);
      // A zero old fraction means nothing was accumulated in that part (e.g. a
      // frictionless continuous slab), so there is nothing to redistribute.
      const relAxial = Math.abs(old.axialRestraint) > 1e-12
        ? r.axialRestraint * fullAxial - accAxial : 0;
      const relBend = Math.abs(old.bendingRestraint) > 1e-12
        ? r.bendingRestraint * fullBend - accBend : 0;
      // K_I the new regime's joint carries under the accumulated actions (zero
      // unless the new regime has an intact ligament), less what is on the books.
      const targetKI = Math.sqrt(h) *
        (solved.wt * fullAxial * axialSifCoeff + (solved.wr * fullBend * bendingSifCoeff) / 6);
      const relKI = targetKI - accKI;

      r.releaseNormalStress  = relAxial;
      r.releaseBendingStress = relBend;
      r.releaseKI            = relKI;
      r.normalStress        += relAxial;
      r.bendingStress       += relBend;
      r.stressIntensityKI   += relKI;
      r.stressTop            = r.normalStress + r.bendingStress;
      r.stressBottom         = r.normalStress - r.bendingStress;
      r.totalStress          = r.stressTop;
      r.maxTensileStress     = Math.max(r.stressTop, r.stressBottom);
    }

    const axial  = accAxial + r.normalStress;
    const bend   = accBend + r.bendingStress;
    const top    = axial + bend;
    const bottom = axial - bend;
    const maxTensile = Math.max(top, bottom);
    const creepKI = accKI + r.stressIntensityKI;

    return {
      result: r,
      active: solved.active,
      creep: {
        hour:                r.hour,
        creepKI,
        creepTotalStress:    top,
        creepStressTop:      top,
        creepStressBottom:   bottom,
        creepMaxTensile:     maxTensile,
        tensileStrength:     strength,
        demandCapacityRatio: strength > 0 ? maxTensile / strength : 0,
        fractureToughness:   toughness,
        toughnessRatio:      toughness > 0 ? creepKI / toughness : 0,
        cracked:             regime === 'cracked',
      },
    };
  }

  let state: SlabRegime = 'continuous';            // regime carried between hours
  let naturalCrackHour: number | undefined;
  let crackDemand: number | undefined;
  let crackStrength: number | undefined;
  let jointActivationHour: number | undefined;
  let activationKI: number | undefined;
  let activationToughness: number | undefined;
  let preCutPeakRatio: number | undefined;
  let preCutPeakRatioHour: number | undefined;
  let intactJointHours = 0;                        // hours with an intact notch…
  let intactJointHoursWithToughness = 0;           // …and a K_IC to test it against
  const exceedanceHoursAfterRelief: number[] = [];

  for (let i = 0; i < nt; i++) {
    const row = hourlyInputs[i];
    const strength  = tensileStrengthAt(i);
    const toughness = toughnessAt(i);

    // Regime for this hour. The saw-cut turns a continuous slab into a jointed
    // one; a natural crack or an activated joint is permanent and is never
    // changed by a later saw-cut.
    const jointCut = sawCutHour === undefined || row.hour >= sawCutHour;
    let regime: SlabRegime = state === 'continuous' && jointCut ? 'jointed' : state;

    let built = buildRow(i, regime, strength, toughness);

    if (regime === 'continuous' && strength > 0) {
      const dcr = built.creep.demandCapacityRatio;
      if (preCutPeakRatio === undefined || dcr > preCutPeakRatio) {
        preCutPeakRatio     = dcr;
        preCutPeakRatioHour = row.hour;
      }

      if (built.creep.creepMaxTensile >= strength) {
        // The slab breaks here: the continuous (infinite-slab) idealization has
        // run out of capacity, so a natural transverse crack forms and the panel
        // is finite from this hour on. Hour i is rebuilt in the cracked regime,
        // which releases the stress accumulated while continuous — the crack
        // forms during this hour, so its end-of-hour state is already relieved.
        naturalCrackHour = row.hour;
        crackDemand      = built.creep.creepMaxTensile;
        crackStrength    = strength;
        regime           = 'cracked';
        built            = buildRow(i, regime, strength, toughness);

        warnings.push(
          `${row.hour} h after placement: creep-adjusted tensile demand (${crackDemand.toFixed(1)} psi) ` +
          `reached the tensile strength (${strength.toFixed(1)} psi) while the slab was still ` +
          `continuous — a natural crack forms and the slab is modeled as a cracked (finite) ` +
          `panel from this hour on.`,
        );
        if (sawCutHour !== undefined && row.hour < sawCutHour) {
          warnings.push(
            `The natural crack at ${row.hour} h after placement precedes the saw-cut at ${sawCutHour} h after placement: ` +
            `results from ${row.hour} h after placement onward describe the cracked slab, and Kᵢ is reported ` +
            `as 0 because the through-depth crack — not the saw-cut ligament — governs.`,
          );
        }
      }
    } else if (regime === 'jointed' && hasNotch && built.active) {
      intactJointHours++;
      if (toughness > 0) {
        intactJointHoursWithToughness++;
        if (built.creep.creepKI >= toughness) {
          // The saw-cut does its job: the crack runs from the notch through the
          // ligament and the joint becomes a working (free) joint. Hour i is
          // rebuilt in the activated regime, releasing the restraint the intact
          // ligament was carrying.
          jointActivationHour = row.hour;
          activationKI        = built.creep.creepKI;
          activationToughness = toughness;
          regime              = 'activated';
          built               = buildRow(i, regime, strength, toughness);
        }
      }
    }

    if (strength > 0 && regime !== 'continuous' && built.creep.creepMaxTensile >= strength) {
      exceedanceHoursAfterRelief.push(row.hour);
    }

    // Commit the hour.
    accAxial += built.result.normalStress;
    accBend  += built.result.bendingStress;
    accKI     = built.creep.creepKI;
    if (built.active) accRegime = regime;
    state = regime;

    hourlyResults.push(built.result);
    creepResults.push(built.creep);
  }

  if (exceedanceHoursAfterRelief.length > 0) {
    warnings.push(
      `Tensile demand still reaches the strength at ${exceedanceHoursAfterRelief.length} hour(s) ` +
      `after the joint/crack relieved the slab (first: ${exceedanceHoursAfterRelief[0]} h after placement); ` +
      `expect additional cracking. The model forms one crack and does not subdivide the panel further.`,
    );
  }
  if (intactJointHours > 0 && intactJointHoursWithToughness === 0) {
    warnings.push(
      'No fracture toughness (K_IC) was supplied for the hours after the saw-cut, so the model ' +
      'cannot tell when the joint cracks through: the saw-cut ligament is treated as intact, ' +
      'and nearly rigid, for the rest of the window.',
    );
  }

  // -------------------------------------------------------------------------
  // Step 4: Saw-cut timing verdict
  // -------------------------------------------------------------------------

  // Was there a pre-cut window to assess at all? Read this from the saw-cut
  // input, not from the emitted regimes: a crack on the very first hour rewrites
  // that row to 'cracked', which would otherwise look like "never continuous".
  const hasPreCutWindow =
    sawCutHour !== undefined && hourlyInputs.some(r => r.hour < sawCutHour);

  // `preCutPeakRatio` is set exactly when at least one continuous hour had a
  // capacity to check against, so it doubles as "the check actually ran". A
  // strength history that only covers post-cut hours cannot clear the saw-cut.
  let verdict: SawCutVerdict;
  if (!hasPreCutWindow)                    verdict = 'jointedThroughout';
  else if (naturalCrackHour !== undefined) verdict = 'crackedBeforeSawCut';
  else if (preCutPeakRatio === undefined)  verdict = 'noStrengthData';
  else                                     verdict = 'ok';

  const cracking: CrackingAssessment = {
    verdict,
    exceedanceHoursAfterRelief,
    ...(sawCutHour !== undefined          ? { sawCutHour } : {}),
    ...(naturalCrackHour !== undefined    ? { naturalCrackHour, crackDemand, crackStrength } : {}),
    ...(jointActivationHour !== undefined ? { jointActivationHour, activationKI, activationToughness } : {}),
    ...(preCutPeakRatio !== undefined     ? { preCutPeakRatio, preCutPeakRatioHour } : {}),
  };

  return { hourlyResults, creepResults, cracking, warnings };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function zeroResult(
  hour: number,
  E: number,
  regime: SlabRegime,
  pseudoUniformTemp = 0,
  pseudoGradientTemp = 0,
): HourlyStressResult {
  return {
    hour,
    elasticModulus:            E,
    radiusOfRelativeStiffness: 0,
    normalForce:               0,
    temperatureMoment:         0,
    jointNormalForce:          0,
    jointMomentPerH:           0,
    stressIntensityKI:         0,
    bendingStress:             0,
    normalStress:              0,
    totalStress:               0,
    stressTop:                 0,
    stressBottom:              0,
    maxTensileStress:          0,
    pseudoUniformTemp,
    pseudoGradientTemp,
    edgeBendingFactor:         0,
    axialRestraint:            0,
    bendingRestraint:          0,
    releaseNormalStress:       0,
    releaseBendingStress:      0,
    releaseKI:                 0,
    solverOk:                  true,
    regime,
  };
}
