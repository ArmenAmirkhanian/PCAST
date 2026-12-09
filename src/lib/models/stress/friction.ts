/**
 * Slab–base friction: coefficient of friction μ → horizontal restraint
 * stiffness k_h for the stress model.
 *
 * The user enters the dimensionless friction coefficient μ (ACPA EB204
 * Table 10; 1.5 for an unstabilized granular subbase), as the original
 * spreadsheet did. The stress model's friction solution, however, is a linear
 * spring — shear stress τ = k_h·u, with k_h in psi/in — so μ is converted here,
 * before the model runs.
 *
 * Conversion (secant stiffness of the friction–slip curve):
 *
 *   τ_max = μ · γ_c · h          peak friction stress under the slab's own weight
 *   k_h   = τ_max / δ_slip       reached at the slip δ_slip
 *
 * with γ_c = 150 pcf (normal-weight concrete) and δ_slip = 0.02 in, the slip at
 * which push-off tests on granular bases reach their peak restraint. For a
 * 10 in slab and μ = 1.5 this gives k_h ≈ 65 psi/in.
 *
 * Limits of the conversion: the spring does not cap at τ_max, so it
 * over-restrains a panel whose end slides further than δ_slip. Jointed panels
 * of ordinary length move less than that at early age (a 15 ft panel cooling
 * 20 °F slides ≈ 0.01 in at each end), so the linear range holds; the
 * continuous (uncut) slab is treated as fully restrained regardless.
 */

/** Unit weight of normal-weight concrete, lb/in³ (150 pcf). */
export const CONCRETE_UNIT_WEIGHT_PCI = 150 / 1728;

/** Slip at which slab–base friction is fully mobilized (in). */
export const FRICTION_MOBILIZATION_SLIP_IN = 0.02;

/**
 * Horizontal restraint stiffness k_h (psi/in) for friction coefficient μ and
 * slab thickness h (in). Returns NaN for a non-finite or negative μ or a
 * non-positive thickness, so the caller's own validation reports it.
 */
export function frictionStiffnessFromCoefficient(mu: number, thicknessIn: number): number {
  if (!Number.isFinite(mu) || mu < 0) return NaN;
  if (!Number.isFinite(thicknessIn) || thicknessIn <= 0) return NaN;
  return (mu * CONCRETE_UNIT_WEIGHT_PCI * thicknessIn) / FRICTION_MOBILIZATION_SLIP_IN;
}
