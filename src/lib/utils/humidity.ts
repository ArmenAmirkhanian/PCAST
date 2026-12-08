/**
 * Relative humidity ↔ dew point.
 *
 * The two weather sources report moisture differently: NOAA hourly climate
 * normals carry a dew point (HLY-DEWP-NORMAL) but no relative humidity, while
 * the NWS grid carries both. RH is what the ACI 305R evaporation estimate needs
 * and what users read, so it is derived here wherever only a dew point exists.
 *
 * Magnus form with the Alduchov & Eskridge (1996) coefficients, accurate to
 * about 0.1 °C dew point over −40 to +50 °C — the whole range this tool sees.
 *
 *   γ(T, RH) = ln(RH/100) + b·T / (c + T)
 *   Td       = c·γ / (b − γ)
 *   RH       = 100 · exp(b·Td/(c + Td) − b·T/(c + T))
 */

const B = 17.625;
const C = 243.04; // °C

/** Relative humidity (%) from air temperature and dew point (°C). Clamped to 0–100. */
export function rhFromDewPoint(airTempC: number, dewPointC: number): number {
  const rh = 100 * Math.exp((B * dewPointC) / (C + dewPointC) - (B * airTempC) / (C + airTempC));
  return Math.min(100, Math.max(0, rh));
}

/** Dew point (°C) from air temperature (°C) and relative humidity (%, > 0). */
export function dewPointFromRh(airTempC: number, rhPct: number): number {
  const rh = Math.min(100, Math.max(0.1, rhPct));
  const gamma = Math.log(rh / 100) + (B * airTempC) / (C + airTempC);
  return (C * gamma) / (B - gamma);
}

/** Null-tolerant form used by the series builders. */
export function rhOrNull(airTempC: number | null, dewPointC: number | null): number | null {
  if (airTempC === null || dewPointC === null) return null;
  if (!Number.isFinite(airTempC) || !Number.isFinite(dewPointC)) return null;
  return rhFromDewPoint(airTempC, dewPointC);
}
