/**
 * Saw-cut window: the latest hour the joint can be cut before the slab is
 * predicted to crack on its own, and a Low / Moderate / High rating of the
 * planned cut against it.
 *
 * Why one extra run is enough
 * ---------------------------
 * Before the saw-cut the slab is continuous, and every continuous-regime hour
 * depends only on the hours before it (the creep operator B is lower
 * triangular; see run.ts). The planned saw-cut therefore cannot change *when*
 * the uncut slab would first crack — it only decides whether the cut gets there
 * first. Running the model once with the cut moved past the end of the window
 * gives that natural-crack hour directly.
 *
 * The latest safe saw-cut hour is reported as ONE HOUR BEFORE that crack hour.
 * The model would technically accept a cut in the crack hour itself (the joint
 * is checked before the crack), but the crack forms during that hour, so
 * cutting then has no margin. The one-hour step is the only margin applied;
 * engineers apply their own beyond it.
 *
 * The EARLIEST saw-cut time — when the concrete can be sawn without raveling —
 * is not modeled.
 */

import { runStressModel } from './run';
import type { StressModelInput } from './types';
import { LOW_RISK_MIN_MARGIN_HOURS } from '$lib/guidance/sawCutRisk';

export type SawCutWindowStatus =
  /** The uncut slab cracks at `uncutCrackHour`; cut by `latestSafeHour`. */
  | 'window'
  /** The uncut slab does not reach its tensile strength within the window. */
  | 'noCrackInWindow'
  /** The uncut slab cracks so soon after set that no cut can precede it. */
  | 'noFeasibleWindow'
  /** No tensile-strength history: the crack hour cannot be found. */
  | 'noStrengthData';

export type SawCutRisk = 'low' | 'moderate' | 'high';

export interface SawCutWindow {
  status: SawCutWindowStatus;
  /** First analyzed hour (set time), hours after placement. */
  firstHour: number;
  /** Last analyzed hour, hours after placement. */
  lastHour: number;
  /** Hour the slab would crack if never cut (hours after placement). */
  uncutCrackHour?: number;
  /** uncutCrackHour − 1: the latest safe saw-cut hour (hours after placement). */
  latestSafeHour?: number;
  /** Planned saw-cut (hours after placement), echoed from the input. */
  plannedHour?: number;
  /** latestSafeHour − plannedHour, whole hours. Negative = cut is too late. */
  marginHours?: number;
  /** Saw-cut timing risk; undefined when it cannot be rated. */
  risk?: SawCutRisk;
  /** Margin (hours) at or above which the rating is Low, as applied. */
  lowRiskMinMarginHours: number;
}

/**
 * Rate a planned saw-cut against the window. Pure; exported for tests.
 * Returns undefined when there is no planned cut or no window to judge it by.
 */
export function rateSawCut(
  status: SawCutWindowStatus,
  marginHours: number | undefined,
  plannedHour: number | undefined,
  lowMin: number = LOW_RISK_MIN_MARGIN_HOURS
): SawCutRisk | undefined {
  if (plannedHour === undefined) return undefined;
  if (status === 'noStrengthData') return undefined;
  if (status === 'noCrackInWindow') return 'low';
  if (status === 'noFeasibleWindow') return 'high';
  if (marginHours === undefined) return undefined;
  if (marginHours < 0) return 'high';
  return marginHours < lowMin ? 'moderate' : 'low';
}

/**
 * Find the saw-cut window for a stress-model input.
 *
 * @param input The same input the main run used; its `sawCutHour` is taken as
 *              the planned cut and is otherwise ignored.
 */
export function assessSawCutWindow(input: StressModelInput): SawCutWindow {
  const hours = input.hourlyInputs.map((r) => r.hour);
  const firstHour = hours.length ? Math.min(...hours) : input.startHour;
  const lastHour = hours.length ? Math.max(...hours) : input.endHour ?? input.startHour;
  const plannedHour = input.sawCutHour;

  // Never cut: move the joint past the window so every hour is continuous
  // until the slab cracks on its own.
  const uncut = runStressModel({ ...input, sawCutHour: lastHour + 1 });
  const crack = uncut.cracking.naturalCrackHour;

  let status: SawCutWindowStatus;
  let latestSafeHour: number | undefined;
  if (uncut.cracking.verdict === 'noStrengthData') {
    status = 'noStrengthData';
  } else if (crack === undefined) {
    status = 'noCrackInWindow';
  } else {
    latestSafeHour = crack - 1;
    status = latestSafeHour < firstHour ? 'noFeasibleWindow' : 'window';
  }

  const marginHours =
    status === 'window' && plannedHour !== undefined && latestSafeHour !== undefined
      ? latestSafeHour - plannedHour
      : undefined;

  return {
    status,
    firstHour,
    lastHour,
    ...(crack !== undefined ? { uncutCrackHour: crack } : {}),
    ...(latestSafeHour !== undefined ? { latestSafeHour } : {}),
    ...(plannedHour !== undefined ? { plannedHour } : {}),
    ...(marginHours !== undefined ? { marginHours } : {}),
    risk: rateSawCut(status, marginHours, plannedHour),
    lowRiskMinMarginHours: LOW_RISK_MIN_MARGIN_HOURS
  };
}
