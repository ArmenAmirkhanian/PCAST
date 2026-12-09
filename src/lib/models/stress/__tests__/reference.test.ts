/**
 * Reference-value tests: every expectation here comes from an independent
 * closed-form result (Bradbury, the semi-infinite Winkler beam, springs in
 * series, elastic superposition), not from a previous run of the model.
 */

import { describe, it, expect } from 'vitest';
import { runStressModel } from '../run';
import { computeBeamRotation, edgeBendingFactor, radiusOfRelativeStiffness, frictionRestraint } from '../beam';
import { computeJointCoefficients } from '../joint';
import { frictionStiffnessFromCoefficient } from '../friction';
import { buildStressInput, MPA_SQRT_M_TO_PSI_SQRT_IN } from '../inputs';
import type { StressModelInput, HourlyInput } from '../types';

const E = 3_000_000;
const NU = 0.15;
const COTE = 5.5e-6;
const H = 10;
const K = 200;
const START = 6;

const SLAB = {
  thickness: H,
  poissonRatio: NU,
  cote: COTE,
  kValue: K,
  jointSpacingFt: 15,
  frictionCoefficient: 65,
};

/** n hours from START at constant modulus; `f` supplies the loads per hour. */
function model(
  n: number,
  f: (hour: number) => Partial<HourlyInput>,
  extra: Partial<StressModelInput> = {},
): StressModelInput {
  return {
    startHour: START,
    endHour: START + n - 1,
    slab: SLAB,
    creep: { a1: 0 }, // creep off unless a test turns it on
    hourlyInputs: Array.from({ length: n }, (_, i) => ({
      hour: START + i,
      elasticModulus: E,
      uniformTempChange: 0,
      gradientTempChange: 0,
      ...f(START + i),
    })),
    ...extra,
  };
}

/** Fully restrained (interior) stresses for a temperature change. */
const sigmaAxialFull = (dT: number) => (-E * COTE * dT) / (1 - NU);
const sigmaBendFullTop = (dTg: number) => (-E * COTE * dTg) / (2 * (1 - NU));

// ---------------------------------------------------------------------------
// End rotation of a free-ended Winkler strip under a thermal moment
// ---------------------------------------------------------------------------

/** Independent solve of w⁗ + w = 0, w″(A) = 1, w‴(A) = 0, even in ξ. */
function rotationIndependent(spaceND: number): number {
  const c = Math.SQRT1_2;
  const x = (spaceND / 2) * c;
  const F1 = Math.cosh(x) * Math.cos(x);
  const F2 = Math.sinh(x) * Math.sin(x);
  const F3 = Math.cosh(x) * Math.sin(x);
  const F4 = Math.sinh(x) * Math.cos(x);
  // w = a·F1 + b·F2;  w″ = −a·F2 + b·F1;  w‴ = −a·c(F3+F4) + b·c(F4−F3)
  const det = -F2 * (F4 - F3) + F1 * (F3 + F4);
  const a = (F4 - F3) / det;
  const b = (F3 + F4) / det;
  return a * c * (F4 - F3) + b * c * (F3 + F4);
}

describe('computeBeamRotation – closed-form references', () => {
  it('matches an independent solution of the beam equation', () => {
    for (const s of [0.5, 1, 2, 3, 5, 8, 12, 20]) {
      expect(computeBeamRotation(s, 1)).toBeCloseTo(rotationIndependent(s), 9);
    }
  });

  it('short panel: free curvature × half-length', () => {
    expect(computeBeamRotation(0.02, 1)).toBeCloseTo(0.01, 6);
  });

  it('long panel: saturates at √2 (semi-infinite beam under an end moment)', () => {
    expect(computeBeamRotation(30, 1)).toBeCloseTo(Math.SQRT2, 6);
    expect(computeBeamRotation(400, 1)).toBeCloseTo(Math.SQRT2, 12);
    expect(computeBeamRotation(1e6, 1)).toBeCloseTo(Math.SQRT2, 12);
  });

  it('is linear in the moment and keeps its sign', () => {
    expect(computeBeamRotation(4, -2.5)).toBeCloseTo(-2.5 * computeBeamRotation(4, 1), 12);
  });
});

// ---------------------------------------------------------------------------
// Sign convention and the fully restrained (continuous) values
// ---------------------------------------------------------------------------

describe('continuous slab – fully restrained interior stresses', () => {
  it('uniform cooling gives E·α·ΔT/(1−ν) of tension on both faces', () => {
    const out = runStressModel(
      model(3, (h) => ({ uniformTempChange: h > START ? -10 : 0 }), { sawCutHour: 99 }),
    );
    const c = out.creepResults[2];
    expect(c.creepStressTop).toBeCloseTo(sigmaAxialFull(-10), 6);
    expect(c.creepStressBottom).toBeCloseTo(sigmaAxialFull(-10), 6);
    expect(c.creepStressTop).toBeGreaterThan(0);
  });

  it('top warmer: top in compression, bottom in tension, E·α·ΔT_g/[2(1−ν)]', () => {
    const out = runStressModel(
      model(3, (h) => ({ gradientTempChange: h > START ? 10 : 0 }), { sawCutHour: 99 }),
    );
    const c = out.creepResults[2];
    const s0 = (E * COTE * 10) / (2 * (1 - NU));
    expect(c.creepStressTop).toBeCloseTo(-s0, 6);
    expect(c.creepStressBottom).toBeCloseTo(+s0, 6);
  });

  it('top cooler (night): top in tension', () => {
    const out = runStressModel(
      model(3, (h) => ({ gradientTempChange: h > START ? -10 : 0 }), { sawCutHour: 99 }),
    );
    expect(out.creepResults[2].creepStressTop).toBeGreaterThan(0);
    expect(out.creepResults[2].creepStressBottom).toBeLessThan(0);
  });
});

// ---------------------------------------------------------------------------
// Free-ended panel: Bradbury curling and friction-only axial restraint
// ---------------------------------------------------------------------------

describe('free-ended panel (free joint)', () => {
  it.each([8, 10, 15, 30])('curling stress is Bradbury C × restrained (%i ft)', (spacingFt) => {
    const out = runStressModel(
      model(3, (h) => ({ gradientTempChange: h > START ? -10 : 0 }), {
        slab: { ...SLAB, jointSpacingFt: spacingFt },
      }),
    );
    const ell = radiusOfRelativeStiffness(E, H, NU, K);
    const C = edgeBendingFactor((spacingFt * 12) / ell);
    expect(out.creepResults[2].creepStressTop).toBeCloseTo(C * sigmaBendFullTop(-10), 6);
    expect(out.hourlyResults[1].bendingRestraint).toBeCloseTo(C, 12);
  });

  it('a short panel curls almost freely; a long one is fully restrained', () => {
    const ell = radiusOfRelativeStiffness(E, H, NU, K);
    expect(edgeBendingFactor(24 / ell)).toBeLessThan(0.01);
    expect(edgeBendingFactor(2000 / ell)).toBeCloseTo(1, 6);
  });

  it('axial stress is the friction share 1 − 1/cosh(βL) of the restrained value', () => {
    const out = runStressModel(model(3, (h) => ({ uniformTempChange: h > START ? -10 : 0 })));
    const El = E / (1 - NU * NU);
    const beta = Math.sqrt(SLAB.frictionCoefficient / (H * El));
    const share = 1 - 1 / Math.cosh(beta * 90);
    expect(frictionRestraint(SLAB.frictionCoefficient, El, H, 180).restraintFraction).toBeCloseTo(share, 12);
    expect(out.creepResults[2].creepStressTop).toBeCloseTo(share * sigmaAxialFull(-10), 6);
    expect(share).toBeLessThan(0.02); // 15 ft panel: friction restrains very little
  });
});

// ---------------------------------------------------------------------------
// Saw-cut joint: springs in series, K_I sign
// ---------------------------------------------------------------------------

describe('saw-cut joint with an intact ligament', () => {
  const jointed = (f: (hour: number) => Partial<HourlyInput>, extra: Partial<StressModelInput> = {}) =>
    runStressModel(model(3, f, { sawcutNormalized: 0.25, ...extra }));

  it('transfer fractions follow K_j/(K_p + K_j) with the notch compliance', () => {
    const out = jointed((h) => ({ uniformTempChange: h > START ? -10 : 0, gradientTempChange: h > START ? -10 : 0 }));
    const r = out.hourlyResults[1];
    const jc = computeJointCoefficients(0.25, NU, H);
    const El = E / (1 - NU * NU);
    const ell = radiusOfRelativeStiffness(E, H, NU, K);
    const beta = Math.sqrt(SLAB.frictionCoefficient / (H * El));
    // Panel end stiffness in the model's normalized DOFs (u/h and θ, both faces).
    const kpAxial = (El * H * H * beta) / (2 * Math.tanh(beta * 90));
    const kpRot = (K * ell ** 3) / (2 * H * rotationIndependent(180 / ell));
    const wt = E / jc.normalCoeffOverE / (kpAxial + E / jc.normalCoeffOverE);
    const wr = E / jc.rotationalCoeffOverE / (kpRot + E / jc.rotationalCoeffOverE);
    expect(r.jointNormalForce / r.normalForce).toBeCloseTo(wt, 10);
    expect((r.jointMomentPerH * H) / r.temperatureMoment).toBeCloseTo(wr, 10);
    // A quarter-depth notch barely softens the section.
    expect(wt).toBeGreaterThan(0.9);
    expect(wr).toBeGreaterThan(0.9);
    // K_I = √h·(σ_joint,axial·ft + σ_joint,bend·fb/6)
    const ki = Math.sqrt(H) *
      (wt * sigmaAxialFull(-10) * jc.axialSifCoeff + (wr * sigmaBendFullTop(-10) * jc.bendingSifCoeff) / 6);
    expect(r.stressIntensityKI).toBeCloseTo(ki, 6);
  });

  it('K_I opens for cooling and for a cooler top, closes for a warmer top', () => {
    const ki = (u: number, g: number) =>
      jointed((h) => ({ uniformTempChange: h > START ? u : 0, gradientTempChange: h > START ? g : 0 }))
        .creepResults[2].creepKI;
    expect(ki(-10, 0)).toBeGreaterThan(0);
    expect(ki(0, -10)).toBeGreaterThan(0);
    expect(ki(0, 10)).toBeLessThan(0);
    expect(ki(10, 0)).toBeLessThan(0);
    // Night-time: cooling and a cooler top act together.
    expect(ki(-10, -10)).toBeCloseTo(ki(-10, 0) + ki(0, -10), 6);
  });

  it('a rigid joint reproduces the continuous slab', () => {
    const f = (h: number) => ({ uniformTempChange: h > START ? -10 : 0, gradientTempChange: h > START ? -10 : 0 });
    const rigid = runStressModel(
      model(3, f, { joint: { normalStiffnessOverE: 1e-12, rotationalStiffnessOverE: 1e-12 } }),
    );
    const continuous = runStressModel(model(3, f, { sawCutHour: 99 }));
    expect(rigid.creepResults[2].creepStressTop).toBeCloseTo(continuous.creepResults[2].creepStressTop, 4);
    expect(rigid.creepResults[2].creepStressBottom).toBeCloseTo(continuous.creepResults[2].creepStressBottom, 4);
  });
});

// ---------------------------------------------------------------------------
// Regime changes release the accumulated stress (elastic superposition)
// ---------------------------------------------------------------------------

describe('regime changes release the stress built up beforehand', () => {
  const ramp = (h: number) => ({
    uniformTempChange: -(h - START),
    gradientTempChange: -0.5 * (h - START),
  });
  const N = 30;

  it('cut at hour X ≡ jointed throughout, from X on (no creep, constant E)', () => {
    const cut = runStressModel(model(N, ramp, { sawcutNormalized: 0.25, sawCutHour: 16 }));
    const always = runStressModel(model(N, ramp, { sawcutNormalized: 0.25 }));
    for (let i = 0; i < N; i++) {
      if (cut.creepResults[i].hour < 16) continue;
      expect(cut.creepResults[i].creepStressTop).toBeCloseTo(always.creepResults[i].creepStressTop, 6);
      expect(cut.creepResults[i].creepStressBottom).toBeCloseTo(always.creepResults[i].creepStressBottom, 6);
      expect(cut.creepResults[i].creepKI).toBeCloseTo(always.creepResults[i].creepKI, 6);
    }
    // Before the cut the continuous slab carries more than the jointed one.
    expect(cut.creepResults[5].creepMaxTensile).toBeGreaterThan(always.creepResults[5].creepMaxTensile);
  });

  it('cutting to a free joint drops the stress to the free-panel value', () => {
    const cut = runStressModel(model(N, ramp, { sawCutHour: 16 }));
    const free = runStressModel(model(N, ramp));
    const at = (o: typeof cut, hour: number) => o.creepResults.find((r) => r.hour === hour)!;
    expect(at(cut, 15).creepMaxTensile).toBeGreaterThan(100);
    for (const hour of [16, 17, 25, START + N - 1]) {
      expect(at(cut, hour).creepStressTop).toBeCloseTo(at(free, hour).creepStressTop, 6);
      expect(at(cut, hour).creepStressBottom).toBeCloseTo(at(free, hour).creepStressBottom, 6);
    }
    const cutRow = cut.hourlyResults.find((r) => r.hour === 16)!;
    expect(cutRow.releaseNormalStress).toBeLessThan(0);
    expect(cut.hourlyResults.filter((r) => r.hour !== 16).every((r) => r.releaseNormalStress === 0)).toBe(true);
  });

  it('a natural crack drops the stress to the free-panel value', () => {
    const cracked = runStressModel(
      model(N, (h) => ({ ...ramp(h), tensileStrength: 150 }), { sawCutHour: 99 }),
    );
    const free = runStressModel(model(N, ramp));
    const crackHour = cracked.cracking.naturalCrackHour!;
    expect(crackHour).toBeGreaterThan(START);
    expect(cracked.cracking.crackDemand!).toBeGreaterThanOrEqual(150);
    for (const c of cracked.creepResults.filter((r) => r.hour >= crackHour)) {
      const f = free.creepResults.find((r) => r.hour === c.hour)!;
      expect(c.creepStressTop).toBeCloseTo(f.creepStressTop, 6);
      expect(c.creepStressBottom).toBeCloseTo(f.creepStressBottom, 6);
      expect(c.creepKI).toBe(0);
    }
    // The relieved slab is nowhere near its strength again.
    expect(cracked.cracking.exceedanceHoursAfterRelief).toEqual([]);
  });

  it('the hourly rows still sum to the creep-adjusted stress (B is a running sum)', () => {
    const out = runStressModel(
      model(N, (h) => ({ ...ramp(h), tensileStrength: 150 }), { sawcutNormalized: 0.25, sawCutHour: 12, creep: { a1: 1 } }),
    );
    let top = 0;
    let ki = 0;
    out.hourlyResults.forEach((r, i) => {
      top += r.stressTop;
      ki += r.stressIntensityKI;
      expect(out.creepResults[i].creepStressTop).toBeCloseTo(top, 8);
      expect(out.creepResults[i].creepKI).toBeCloseTo(ki, 8);
    });
  });
});

// ---------------------------------------------------------------------------
// Joint activation: K_I reaches K_IC after the saw-cut
// ---------------------------------------------------------------------------

describe('joint activation (K_I ≥ K_IC)', () => {
  const ramp = (h: number) => ({ uniformTempChange: -(h - START), gradientTempChange: -0.5 * (h - START) });
  const N = 30;
  const CUT = 12;
  const withToughness = (kic: number) =>
    runStressModel(
      model(N, (h) => ({ ...ramp(h), fractureToughness: kic, tensileStrength: 1e6 }), {
        sawcutNormalized: 0.25,
        sawCutHour: CUT,
      }),
    );

  it('activates at the first post-cut hour where creep K_I reaches K_IC', () => {
    const intact = runStressModel(model(N, ramp, { sawcutNormalized: 0.25, sawCutHour: CUT }));
    const KIC = 1500;
    const expected = intact.creepResults.find((r) => r.hour >= CUT && r.creepKI >= KIC)!.hour;
    const out = withToughness(KIC);
    expect(out.cracking.jointActivationHour).toBe(expected);
    expect(out.cracking.activationKI!).toBeGreaterThanOrEqual(KIC);
    expect(out.cracking.activationToughness).toBe(KIC);
    for (const r of out.hourlyResults) {
      const want = r.hour < CUT ? 'continuous' : r.hour < expected ? 'jointed' : 'activated';
      expect(r.regime).toBe(want);
    }
    // Activation is the saw-cut working, not a failure of its timing.
    expect(out.cracking.verdict).toBe('ok');
    expect(out.cracking.naturalCrackHour).toBeUndefined();
  });

  it('an activated joint is a free joint: K_I = 0 and free-panel stresses', () => {
    const out = withToughness(1500);
    const free = runStressModel(model(N, ramp));
    const hour = out.cracking.jointActivationHour!;
    for (const c of out.creepResults.filter((r) => r.hour >= hour)) {
      const f = free.creepResults.find((r) => r.hour === c.hour)!;
      expect(c.creepKI).toBe(0);
      expect(c.creepStressTop).toBeCloseTo(f.creepStressTop, 6);
      expect(c.creepStressBottom).toBeCloseTo(f.creepStressBottom, 6);
    }
    const before = out.creepResults.find((r) => r.hour === hour - 1)!;
    const after = out.creepResults.find((r) => r.hour === hour)!;
    expect(after.creepMaxTensile).toBeLessThan(0.5 * before.creepMaxTensile);
  });

  it('K_I already above K_IC at the cut hour activates the joint immediately', () => {
    const out = withToughness(50);
    expect(out.cracking.jointActivationHour).toBe(CUT);
    expect(out.hourlyResults.some((r) => r.regime === 'jointed')).toBe(false);
  });

  it('a tough ligament never activates within the window', () => {
    const out = withToughness(1e9);
    expect(out.cracking.jointActivationHour).toBeUndefined();
    expect(out.hourlyResults.some((r) => r.regime === 'activated')).toBe(false);
  });

  it('without K_IC the ligament stays intact and the run says so', () => {
    const out = runStressModel(model(N, ramp, { sawcutNormalized: 0.25, sawCutHour: CUT }));
    expect(out.cracking.jointActivationHour).toBeUndefined();
    expect(out.warnings.some((w) => /fracture toughness/i.test(w))).toBe(true);
  });

  it('a natural crack before the cut is never re-labelled as an activated joint', () => {
    const out = runStressModel(
      model(N, (h) => ({ ...ramp(h), tensileStrength: 100, fractureToughness: 50 }), {
        sawcutNormalized: 0.25,
        sawCutHour: 20,
      }),
    );
    expect(out.cracking.verdict).toBe('crackedBeforeSawCut');
    expect(out.cracking.jointActivationHour).toBeUndefined();
    expect(out.hourlyResults.some((r) => r.regime === 'activated' || r.regime === 'jointed')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Input guards and conversions
// ---------------------------------------------------------------------------

describe('input guards and conversions', () => {
  it('refuses a NaN subgrade modulus instead of running on it', () => {
    expect(() => runStressModel(model(3, () => ({}), { slab: { ...SLAB, kValue: NaN } }))).toThrow(/kValue/);
    expect(() =>
      runStressModel(model(3, () => ({}), { slab: { ...SLAB, frictionCoefficient: NaN } })),
    ).toThrow(/frictionCoefficient/);
    expect(() => runStressModel(model(3, (h) => ({ uniformTempChange: h > START ? NaN : 0 })))).toThrow(/non-finite/);
  });

  it('friction coefficient → stiffness: μ·γ·h/δ', () => {
    // 1.5 × (150/1728 lb/in³) × 10 in / 0.02 in = 65.1 psi/in
    expect(frictionStiffnessFromCoefficient(1.5, 10)).toBeCloseTo(65.104, 3);
    expect(frictionStiffnessFromCoefficient(0, 10)).toBe(0);
    expect(frictionStiffnessFromCoefficient(-1, 10)).toBeNaN();
  });

  it('buildStressInput converts μ to k_h and K_IC to psi·√in', () => {
    const thermal = Array.from({ length: 13 }, (_, i) => ({ temps: [20 - i, 20 - 0.5 * i, 20] }));
    const maturity = Array.from({ length: 13 }, (_, i) => ({
      hour: i,
      degreeOfHydration: 0.05 * i,
      strength: 100,
      ...(i >= 6 ? { kic: 0.5 } : {}),
    }));
    const { input, notes } = buildStressInput({
      startHour: 6,
      slab: { thicknessIn: 10, jointSpacingFt: 15, poissonRatio: 0.15, coteF: 5.5e-6, kValue: 200, frictionCoefficient: 1.5 },
      matureModulusPsi: 4.5e6,
      alphaUltimate: 0.8,
      sawcutNormalized: 0.25,
      sawCutHour: 9,
      maturity,
      thermal,
    });
    expect(input).not.toBeNull();
    expect(input!.slab.frictionCoefficient).toBeCloseTo(65.104, 3);
    expect(notes.some((n) => /65\.1 psi\/in/.test(n))).toBe(true);
    // 1 MPa·√m = 910.05 psi·√in
    expect(MPA_SQRT_M_TO_PSI_SQRT_IN).toBeCloseTo(910.05, 1);
    expect(input!.hourlyInputs.every((r) => Math.abs(r.fractureToughness! - 0.5 * MPA_SQRT_M_TO_PSI_SQRT_IN) < 1e-9)).toBe(true);
    expect(notes.some((n) => /K_IC/.test(n))).toBe(false);
  });
});
