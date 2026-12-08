/**
 * Inverse-distance weighting (Shepard's method) of the hourly climate normals
 * from the nearest NOAA stations onto the project coordinates.
 *
 *   w_i = 1 / d_i^p,   value = Σ w_i v_i / Σ w_i
 *
 * with p = 2. Each hour and each variable is blended separately over the
 * stations that report a value for it, so one station's missing hour does not
 * pull the blend toward zero or drop the hour altogether.
 *
 * No elevation (lapse-rate) correction is applied: the blend assumes the
 * stations sit at a representative elevation for the site.
 */

/** Distance exponent. 2 is the conventional choice for meteorological fields. */
export const IDW_POWER = 2;

/**
 * Below this distance a station is treated as being at the site and its values
 * are used as-is. Avoids the 1/0 singularity and the numerically meaningless
 * weights of a station a few meters away.
 */
export const IDW_COINCIDENT_KM = 0.1;

/**
 * Normalized weights for stations at the given distances (km). Sum to 1. If a
 * station is within `IDW_COINCIDENT_KM` the nearest such station gets weight 1.
 * Non-finite or negative distances get weight 0; if nothing is usable, all
 * weights are 0.
 */
export function idwWeights(distancesKm: number[], power = IDW_POWER): number[] {
  const usable = distancesKm.map((d) => Number.isFinite(d) && d >= 0);
  let coincident = -1;
  distancesKm.forEach((d, i) => {
    if (usable[i] && d <= IDW_COINCIDENT_KM && (coincident < 0 || d < distancesKm[coincident])) {
      coincident = i;
    }
  });
  if (coincident >= 0) return distancesKm.map((_, i) => (i === coincident ? 1 : 0));

  const raw = distancesKm.map((d, i) => (usable[i] ? 1 / Math.pow(d, power) : 0));
  const total = raw.reduce((s, w) => s + w, 0);
  return total > 0 ? raw.map((w) => w / total) : raw.map(() => 0);
}

/**
 * Weighted mean of `values` using `weights`, renormalized over the entries
 * that are not null. Null when no weighted entry has a value.
 */
export function weightedMean(values: (number | null)[], weights: number[]): number | null {
  let sum = 0;
  let wsum = 0;
  values.forEach((v, i) => {
    const w = weights[i] ?? 0;
    if (v === null || !Number.isFinite(v) || w <= 0) return;
    sum += w * v;
    wsum += w;
  });
  return wsum > 0 ? sum / wsum : null;
}

export type IdwHourRow = {
  offsetHr: number;
  month: number;
  day: number;
  hour: number;
  temp: number | null;
  cloud: number | null;
  wind: number | null;
  /**
   * Dew point (°C). Blended as a temperature, like `temp`; relative humidity is
   * then derived from the blended pair rather than blended itself, because RH
   * is not linear in temperature and a weighted mean of RHs at different
   * temperatures is not the RH of anything.
   */
  dewPoint?: number | null;
};

export type IdwSource = { distanceKm: number; hourly: IdwHourRow[] };

/**
 * Blend station series onto the site. Rows are matched by `offsetHr`; the
 * calendar fields come from the first station that has that hour (all stations
 * share one clock in the normals query, so they agree).
 */
export function idwBlendHourly(sources: IdwSource[], power = IDW_POWER): IdwHourRow[] {
  const weights = idwWeights(
    sources.map((s) => s.distanceKm),
    power
  );
  const byOffset = new Map<number, (IdwHourRow | undefined)[]>();
  sources.forEach((s, i) => {
    for (const row of s.hourly) {
      let slot = byOffset.get(row.offsetHr);
      if (!slot) {
        slot = new Array(sources.length);
        byOffset.set(row.offsetHr, slot);
      }
      slot[i] = row;
    }
  });

  return Array.from(byOffset.entries())
    .sort(([a], [b]) => a - b)
    .map(([offsetHr, slot]) => {
      const first = slot.find(Boolean)!;
      const pick = (k: 'temp' | 'cloud' | 'wind' | 'dewPoint') =>
        weightedMean(
          slot.map((r) => (r ? (r[k] ?? null) : null)),
          weights
        );
      return {
        offsetHr,
        month: first.month,
        day: first.day,
        hour: first.hour,
        temp: pick('temp'),
        cloud: pick('cloud'),
        wind: pick('wind'),
        dewPoint: pick('dewPoint')
      };
    });
}
