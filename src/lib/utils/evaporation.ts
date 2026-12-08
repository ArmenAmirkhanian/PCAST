/**
 * Surface-moisture evaporation rate and plastic-shrinkage risk (ACI 305R).
 *
 * Why this exists: plastic-shrinkage cracking happens while the concrete is
 * still plastic, when water leaves the surface faster than bleed water replaces
 * it. The thermal and stress models in this tool do not represent that — they
 * carry no moisture term at all — so humidity, the variable that most governs
 * it, had no effect on any result. This module adds the standard industry check
 * alongside them rather than inside them: it changes no thermal or stress
 * output.
 *
 * Rate: Uno (1998), the closed form of the ACI 305R evaporation nomograph
 * (ACI 305R-10, Eq. 2.1.5):
 *
 *   E = 5 · ([Tc + 18]^2.5 − r·[Ta + 18]^2.5) · (V + 4) × 10⁻⁶
 *
 *   E  evaporation rate, kg/m²/h
 *   Tc concrete (water-surface) temperature, °C
 *   Ta air temperature, °C
 *   r  relative humidity, fraction (0–1)
 *   V  wind speed, km/h
 *
 * Simplifications, each stated to the user wherever the result is shown:
 *
 *  • Tc is held at the **delivery temperature** from Project Info for every
 *    hour. The real surface temperature drifts with hydration and weather; the
 *    modeled surface temperature would need the thermal run first. Delivery
 *    temperature is the value a field engineer would put into the nomograph.
 *  • The nomograph expects wind at about 0.5 m (20 in.) above the surface. The
 *    weather data is measured or forecast at 10 m, where wind is stronger, so
 *    the rate is somewhat overstated — the conservative direction.
 *  • The check is reported over the first `EVAP_WINDOW_HOURS` after placement
 *    only. Past final set and once curing is applied, plastic shrinkage no
 *    longer applies, and holding the concrete at delivery temperature stops
 *    being a reasonable approximation.
 */

/** kg/m²/h → lb/ft²/h. */
export const KG_M2_H_TO_LB_FT2_H = 0.204816;

/**
 * ACI 305R: precautions against plastic-shrinkage cracking are needed when the
 * rate approaches 1.0 kg/m²/h (0.2 lb/ft²/h).
 */
export const EVAP_LIMIT_KG = 1.0;

/**
 * ACI 305R: concretes that bleed little — low w/cm, silica fume, high fines —
 * can crack at about half that rate, 0.5 kg/m²/h (0.1 lb/ft²/h).
 */
export const EVAP_CAUTION_KG = 0.5;

/**
 * Hours after placement over which the check is reported. Twelve hours spans
 * the plastic period and final set of ordinary paving mixes, including slow
 * cool-weather sets; beyond it the delivery-temperature assumption is not
 * defensible.
 */
export const EVAP_WINDOW_HOURS = 12;

/**
 * Uno (1998) evaporation rate, kg/m²/h. Negative values — air wetter than the
 * surface can evaporate into — are reported as 0.
 */
export function unoEvaporationRate(
  concreteTempC: number,
  airTempC: number,
  rhPct: number,
  windKmh: number
): number {
  const r = Math.min(100, Math.max(0, rhPct)) / 100;
  const v = Math.max(0, windKmh);
  const e = 5 * ((concreteTempC + 18) ** 2.5 - r * (airTempC + 18) ** 2.5) * (v + 4) * 1e-6;
  return Math.max(0, e);
}

export type EvapLevel = 'ok' | 'caution' | 'high';

export function evapLevel(rateKg: number): EvapLevel {
  if (rateKg >= EVAP_LIMIT_KG) return 'high';
  if (rateKg >= EVAP_CAUTION_KG) return 'caution';
  return 'ok';
}

/** Inputs per hour, as the form store holds them (SI). */
export type EvapInputRow = {
  offsetHr: number;
  airTempC: number;
  windMps: number;
  rhPct?: number | null;
};

export type EvapHour = {
  /** Hours after placement (= offsetHr; 0 = placement). */
  hour: number;
  airTempC: number;
  windMps: number;
  rhPct: number | null;
  /** Null when the hour has no humidity value. */
  rateKg: number | null;
  level: EvapLevel | null;
};

export type EvapAssessment = {
  /** Concrete temperature used for every hour (°C): the delivery temperature. */
  concreteTempC: number;
  hours: EvapHour[];
  /** Highest rate in the window and the hour it occurs, null when no hour has RH. */
  peakRateKg: number | null;
  peakHour: number | null;
  /** Hours at or above `EVAP_LIMIT_KG` / at or above `EVAP_CAUTION_KG` (the latter includes the former). */
  highHours: number[];
  cautionHours: number[];
  /** Hours in the window with no humidity value, so no rate. */
  missingRhHours: number[];
};

/**
 * Evaluate the evaporation check over the first `windowHours` of the series.
 * Returns null when there is no concrete temperature or no weather to assess.
 */
export function assessEvaporation(
  rows: EvapInputRow[],
  concreteTempC: number | null,
  windowHours: number = EVAP_WINDOW_HOURS
): EvapAssessment | null {
  if (concreteTempC === null || !Number.isFinite(concreteTempC) || !rows.length) return null;

  const hours: EvapHour[] = [...rows]
    .sort((a, b) => a.offsetHr - b.offsetHr)
    .filter((r) => r.offsetHr < windowHours)
    .map((r) => {
      const rh = typeof r.rhPct === 'number' && Number.isFinite(r.rhPct) ? r.rhPct : null;
      const rateKg =
        rh === null ? null : unoEvaporationRate(concreteTempC, r.airTempC, rh, r.windMps * 3.6);
      return {
        hour: r.offsetHr,
        airTempC: r.airTempC,
        windMps: r.windMps,
        rhPct: rh,
        rateKg,
        level: rateKg === null ? null : evapLevel(rateKg)
      };
    });

  let peakRateKg: number | null = null;
  let peakHour: number | null = null;
  for (const h of hours) {
    if (h.rateKg !== null && (peakRateKg === null || h.rateKg > peakRateKg)) {
      peakRateKg = h.rateKg;
      peakHour = h.hour;
    }
  }

  return {
    concreteTempC,
    hours,
    peakRateKg,
    peakHour,
    highHours: hours.filter((h) => h.level === 'high').map((h) => h.hour),
    cautionHours: hours.filter((h) => h.level === 'high' || h.level === 'caution').map((h) => h.hour),
    missingRhHours: hours.filter((h) => h.rateKg === null).map((h) => h.hour)
  };
}

/**
 * "hours 1–3, 7 after placement" — consecutive hours (hours after placement)
 * collapsed, as the rain and evaporation warnings quote them.
 */
export function hourSpanLabel(hours: number[]): string {
  const sorted = [...hours].sort((a, b) => a - b);
  const spans: string[] = [];
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    spans.push(i === j ? `${sorted[i]}` : `${sorted[i]}–${sorted[j]}`);
    i = j + 1;
  }
  if (!spans.length) return '';
  const plural = sorted.length > 1;
  return `${plural ? 'hours' : 'hour'} ${spans.join(', ')} after placement`;
}
