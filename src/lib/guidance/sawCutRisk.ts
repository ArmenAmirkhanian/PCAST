/**
 * Saw-cut timing risk thresholds — the single place to set how the
 * Low / Moderate / High indicator on the Analysis tab and in the report is
 * assigned.
 *
 * The indicator is based on the TIME MARGIN between the planned saw-cut and the
 * latest safe saw-cut time (one hour before the uncut slab is predicted to crack
 * on its own; see `assessSawCutWindow` in $lib/models/stress/sawcut.ts):
 *
 *   margin = latest safe hour − planned saw-cut hour   (whole hours)
 *
 *   High      margin < 0                     — the cut is planned after the
 *                                              latest safe time (includes every
 *                                              run where the slab cracks before
 *                                              the cut)
 *   Moderate  0 ≤ margin < LOW_RISK_MIN_MARGIN_HOURS
 *   Low       margin ≥ LOW_RISK_MIN_MARGIN_HOURS, or no natural crack is
 *             predicted anywhere in the analysis window
 *
 * A margin in hours is used, rather than a stress-to-strength ratio, because
 * acceptable ratio limits for early-age saw-cut timing are not yet established
 * from field data. The ratio is still reported beside the indicator.
 *
 * ---------------------------------------------------------------------------
 * HOW TO EDIT
 * ---------------------------------------------------------------------------
 * Change LOW_RISK_MIN_MARGIN_HOURS. It must be a whole number ≥ 1. The value
 * is printed with the indicator so a report states the rule it was judged by.
 */

/** Smallest margin (whole hours) before the latest safe saw-cut time rated Low. */
export const LOW_RISK_MIN_MARGIN_HOURS = 2;
