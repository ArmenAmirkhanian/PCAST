/**
 * Beam-on-elastic-foundation analysis for a concrete slab panel.
 *
 * Originally converted from VBA Sub beamEL() and Sub horizontal1() in
 * BeamModule; the end-rotation solution was re-derived for calculation v3.0.0.
 *
 * Coordinate system:
 *   - x = 0 at slab center, x = L = jointSpacing/2 at the joint
 *   - Non-dimensional coordinate: ξ = x / ℓ  (ℓ = radius of relative stiffness)
 */

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Radius of relative stiffness ℓ (in) for a slab on a Winkler foundation */
export function radiusOfRelativeStiffness(
  E: number,       // elastic modulus (psi)
  h: number,       // slab thickness (in)
  nu: number,      // Poisson's ratio
  k: number,       // modulus of subgrade reaction (psi/in)
): number {
  return ((E * h * h * h) / (12 * (1 - nu * nu) * k)) ** 0.25;
}

// ---------------------------------------------------------------------------
// Winkler-foundation beam rotation at the joint
// ---------------------------------------------------------------------------

/**
 * Non-dimensional free rotation θ̄ at the panel end (ξ = A = L/2ℓ) of a
 * free-ended Winkler-foundation strip curled by a thermal moment.
 *
 * Governing equation (ξ = x/ℓ, ℓ = (D/k)^¼):   d⁴w/dξ⁴ + w = 0
 * with symmetry at ξ = 0 and, at the free end ξ = A, zero shear and the
 * moment condition  w″(A) = m̄  (m̄ = M_T/(k·ℓ²), the non-dimensional thermal
 * moment). The even solutions are cosh(cξ)cos(cξ) and sinh(cξ)sin(cξ) with
 * c = 1/√2; solving the two end conditions gives the closed form
 *
 *   θ̄ = √2 · [cosh 2x − cos 2x] / [sinh 2x + sin 2x] · m̄,    x = A/√2
 *
 * Limits: θ̄ → A·m̄ for a short panel (free curvature × half-length) and
 * θ̄ → √2·m̄ for a long one (the semi-infinite beam under an end moment). The
 * same solution gives the Bradbury mid-panel factor returned by
 * {@link edgeBendingFactor}.
 *
 * (Calculation v3.0.0 replaced an earlier expression that grew without bound
 * with panel length instead of saturating at √2.)
 *
 * The sign follows m̄, so M_T/θ is a positive rotational stiffness.
 *
 * @param spaceND    Non-dimensional joint spacing L/ℓ
 * @param momTempND  Non-dimensional temperature moment M_T / (ℓ² · k)
 * @returns          Non-dimensional end rotation (multiply by 1/ℓ for radians)
 */
export function computeBeamRotation(spaceND: number, momTempND: number): number {
  const x = spaceND / 2 / Math.SQRT2;
  // cosh/sinh overflow long before the ratio stops being 1 to machine precision.
  if (x > 18) return Math.SQRT2 * momTempND;
  if (x < 1e-6) return (spaceND / 2) * momTempND;
  const ratio =
    (Math.cosh(2 * x) - Math.cos(2 * x)) / (Math.sinh(2 * x) + Math.sin(2 * x));
  return Math.SQRT2 * ratio * momTempND;
}

// ---------------------------------------------------------------------------
// Horizontal (friction) analysis (Sub horizontal1)
// ---------------------------------------------------------------------------

/**
 * Joint opening displacement and mid-slab friction stress for a slab with
 * distributed horizontal friction restraint.
 *
 * The governing ODE is: EA·u″ − kh·u = −EA·ε₀
 * Solution: u(x) = c₀₁·(−e^{−βx} + e^{βx}) + particular
 *
 * @param kh    Horizontal friction coefficient (psi/in)
 * @param El    E/(1−ν²) – plane-stress modulus (psi)
 * @param h     Slab thickness (in)
 * @param L0    Joint spacing, full length (in)
 * @param eps0  Free thermal strain = COTE × ΔT_c
 * @returns     uc (joint opening, in) and stressC (mid-slab axial stress, psi)
 *
 * VBA: Sub horizontal1()
 */
export function computeHorizontalFriction(
  kh: number,
  El: number,
  h: number,
  L0: number,
  eps0: number,
): { uc: number; stressC: number } {
  const L = L0 / 2;
  const beta = Math.sqrt(kh / (h * El));
  const z = beta * L;

  // Small-β limit (kh → 0): free slip, joint opens to ε₀·L, no mid-slab stress.
  if (z < 1e-8) {
    return { uc: eps0 * L, stressC: 0 };
  }

  // General case: u(x=L) = (ε₀/β)·tanh(βL),  σ(x=0) = El·ε₀·(1/cosh(βL) − 1)
  const uc     = (eps0 / beta) * Math.tanh(z);
  const stressC = El * eps0 * (1 / Math.cosh(z) - 1);

  return { uc, stressC };
}

/**
 * Load-independent form of {@link computeHorizontalFriction}: what base friction
 * does to a panel of length L0 with free ends, per unit free strain.
 *
 *   endDisplacementPerStrain = u(L)/ε₀ = tanh(βL)/β   (in; → L as kh → 0)
 *   restraintFraction        = 1 − 1/cosh(βL)         (share of the fully
 *                              restrained axial stress that friction alone
 *                              builds up at mid-panel; 0 = free, → 1 = long)
 */
export function frictionRestraint(
  kh: number,
  El: number,
  h: number,
  L0: number,
): { endDisplacementPerStrain: number; restraintFraction: number } {
  const L = L0 / 2;
  const beta = Math.sqrt(kh / (h * El));
  const z = beta * L;
  if (!(z >= 1e-8)) return { endDisplacementPerStrain: L, restraintFraction: 0 };
  return {
    endDisplacementPerStrain: Math.tanh(z) / beta,
    restraintFraction: 1 - 1 / Math.cosh(z),
  };
}

// ---------------------------------------------------------------------------
// Non-dimensional edge-bending stress factor (VBA inline in BeamPrep)
// ---------------------------------------------------------------------------

/**
 * Non-dimensional bending stress reduction factor for a Winkler beam.
 *
 * stressB1 = 1 − 2·cos(s/2√2)·cosh(s/2√2) / [sin(s/√2) + sinh(s/√2)]
 *              × [tan(s/2√2) + tanh(s/2√2)]
 *
 * where s = spaceND (L/ℓ).
 *
 * This is Bradbury's finite-length factor C: the mid-panel curling stress of a
 * panel with free ends is C × the fully-restrained value (C → 0 for a short
 * panel, → 1 for a long one, with a small overshoot near L/ℓ ≈ 8.5).
 */
export function edgeBendingFactor(spaceND: number): number {
  const sl = spaceND / Math.sqrt(8);    // = (L/ℓ) / (2√2) = A/√2
  const s2 = spaceND / Math.SQRT2;      // = (L/ℓ) / √2

  const denom = Math.sin(s2) + Math.sinh(s2);
  if (Math.abs(denom) < 1e-30) return 1;

  return (
    1 -
    (2 * Math.cos(sl) * Math.cosh(sl) * (Math.tan(sl) + Math.tanh(sl))) / denom
  );
}
