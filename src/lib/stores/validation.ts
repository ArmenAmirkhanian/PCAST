/**
 * Hard-limit errors for inputs that live in shared stores and feed more than
 * one model. Each tab reads the entries it needs to show inline messages and
 * to disable its Run button. Limits are set in $lib/guidance/limits.ts.
 *
 * Inputs held as local component state (set time, Hu, cement content) are
 * checked in their own components with the same checkLimit().
 */

import { derived } from 'svelte/store';
import { materials, slabLayout, projectInfo } from './form';
import { unitSystem, toDisplayThickness, toDisplaySpacing, toDisplayTemp } from './units';
import {
  checkLimit,
  validateStrengthCurve,
  type CurveValidation,
  type ValueFormatter,
} from '$lib/guidance/validate';
import type { UnitSystem } from '$lib/types';

const PSI_TO_MPA = 0.00689476;

/** Display formatters per unit system, so messages show the user's units. */
export function formatters(sys: UnitSystem) {
  const n = (v: number) => Number(v.toPrecision(4));
  return {
    stress: ((psi: number) =>
      sys === 'us' ? `${n(psi)} psi` : `${n(psi * PSI_TO_MPA)} MPa`) as ValueFormatter,
    thickness: ((inches: number) =>
      `${n(toDisplayThickness(inches, sys))} ${sys === 'us' ? 'in' : 'mm'}`) as ValueFormatter,
    spacing: ((ft: number) =>
      `${n(toDisplaySpacing(ft, sys))} ${sys === 'us' ? 'ft' : 'm'}`) as ValueFormatter,
    temp: ((f: number) => `${n(toDisplayTemp(f, sys))} ${sys === 'us' ? '°F' : '°C'}`) as ValueFormatter,
  };
}

export interface SharedInputErrors {
  waterCementRatio: string | null;
  fc28Psi: string | null;
  strengthCurve: CurveValidation;
  tensileCoeff: string | null;
  thickness: string | null;
  jointSpacing: string | null;
  deliveryTemp: string | null;
  /** Errors that block the concrete maturity run. */
  maturityBlocking: string[];
  /** Errors that block the thermal (Results tab) run. */
  thermalBlocking: string[];
  /** Errors that block the stress analysis run (beyond its own parameters). */
  stressBlocking: string[];
}

const numOrBlank = (v: unknown): number | '' =>
  typeof v === 'number' && Number.isFinite(v) ? v : '';

export const sharedInputErrors = derived(
  [materials, slabLayout, projectInfo, unitSystem],
  ([$m, $s, $p, $sys]): SharedInputErrors => {
    const f = formatters($sys);

    // Blank is reported by the existing "missing input" checklists; here only
    // an entered value is judged, so the two messages never duplicate.
    const waterCementRatio = checkLimit('waterCementRatio', numOrBlank($m.waterCementRatio), {
      allowBlank: true,
    });
    const curveMode = $m.strengthInputMode === 'curve';
    const fc28Psi = curveMode
      ? null
      : checkLimit('fc28Psi', numOrBlank($m.fc28Psi), { allowBlank: true, fmt: f.stress });
    const strengthCurve = validateStrengthCurve(curveMode ? $m.strengthCurve : [], f.stress);
    const usesCompressive = curveMode ? !strengthCurve.allBlank : $m.fc28Psi !== '';
    const tensileCoeff = usesCompressive
      ? checkLimit('tensileCoeff', numOrBlank($m.tensileCoeff))
      : null;
    const thickness = checkLimit('thicknessIn', numOrBlank($s.thickness), {
      allowBlank: true,
      fmt: f.thickness,
    });
    const jointSpacing = checkLimit('jointSpacingFt', numOrBlank($s.jointSpacing), {
      allowBlank: true,
      fmt: f.spacing,
    });
    const deliveryTemp = checkLimit('deliveryTempF', numOrBlank($p.deliveryTempF), {
      allowBlank: true,
      fmt: f.temp,
    });

    const curveErrors = curveMode
      ? [
          ...strengthCurve.errors,
          ...(strengthCurve.rowErrors.some(Boolean)
            ? ['Fix the highlighted rows in the strength development curve (Materials tab).']
            : []),
        ]
      : [];

    const where = (msg: string | null, tab: string) => (msg ? [`${msg} (${tab} tab)`] : []);
    const maturityBlocking = [
      ...where(waterCementRatio, 'Materials'),
      ...where(fc28Psi, 'Materials'),
      ...curveErrors,
      ...where(tensileCoeff, 'Materials'),
      ...where(deliveryTemp, 'Project Info'),
    ];
    const thermalBlocking = [
      ...where(thickness, 'Slab Layout'),
      ...where(deliveryTemp, 'Project Info'),
    ];
    const stressBlocking = [
      ...where(thickness, 'Slab Layout'),
      ...where(jointSpacing, 'Slab Layout'),
    ];

    return {
      waterCementRatio,
      fc28Psi,
      strengthCurve,
      tensileCoeff,
      thickness,
      jointSpacing,
      deliveryTemp,
      maturityBlocking,
      thermalBlocking,
      stressBlocking,
    };
  },
);
