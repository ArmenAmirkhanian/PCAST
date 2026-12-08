/**
 * Project-site resolution.
 *
 * The site can be given three ways (see `LocationMode`). Everything downstream
 * — the map, the weather lookups, the report — needs only a point and a label,
 * so this module reduces each mode to a `ProjectLocation` in one place. Before
 * it existed the city lookup was repeated in three components, and any one of
 * them falling out of step would have put the report at a different place from
 * the analysis.
 */
import type {
  Airport,
  PlacesIndex,
  ProjectInfoForm,
  ProjectLocation
} from '$lib/types';

/** Why a set of coordinates was refused; null when they are usable. */
export function coordinateError(lat: number | '', lon: number | ''): string | null {
  if (lat === '' || lon === '') return 'Enter both latitude and longitude.';
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return 'Coordinates must be numbers.';
  if (lat < -90 || lat > 90) return 'Latitude must be between −90 and 90.';
  if (lon < -180 || lon > 180) return 'Longitude must be between −180 and 180.';
  return null;
}

/**
 * Rough extents of the areas NOAA normals and NWS forecasts cover: the lower
 * 48, Alaska (including the Aleutians either side of 180°), Hawaii, and Puerto
 * Rico / USVI. Used only to warn — a point outside still resolves, it just
 * lands on whichever stations happen to be nearest.
 */
const US_BOXES: [number, number, number, number][] = [
  // [minLat, maxLat, minLon, maxLon]
  [24, 50, -125, -66],
  [51, 72, -180, -129],
  [51, 55, 172, 180],
  [18, 23, -161, -154],
  [17, 19, -68, -64]
];

export function isLikelyInUS(lat: number, lon: number): boolean {
  return US_BOXES.some(([a, b, c, d]) => lat >= a && lat <= b && lon >= c && lon <= d);
}

/**
 * Normalise what a user types as an airport code: trim and upper-case. A
 * four-letter ICAO code such as "KTCL" needs no rewriting — it matches the
 * airport's `icao` field directly.
 */
export function normaliseAirportCode(raw: string): string {
  return raw.trim().toUpperCase();
}

/**
 * Find an airport by identifier. FAA codes are matched first, then ICAO, then
 * IATA: a few US airports carry an IATA code that is another airport's FAA
 * identifier, and in the US the FAA one is what people mean.
 */
export function findAirport(raw: string, airports: Airport[]): Airport | null {
  const code = normaliseAirportCode(raw);
  if (code.length < 3) return null;
  return (
    airports.find((a) => a.code === code) ??
    airports.find((a) => a.icao === code) ??
    airports.find((a) => a.iata === code) ??
    null
  );
}

/** "TCL – Tuscaloosa National Airport (Tuscaloosa, AL)" */
export function airportLabel(a: Airport): string {
  const where = [a.city, a.state].filter(Boolean).join(', ');
  return `${a.code} – ${a.name}${where ? ` (${where})` : ''}`;
}

export function findCity(state: string, city: string, places: PlacesIndex) {
  if (!state || !city) return null;
  return (
    (places[state] || []).find((p) => p.city.toLowerCase() === city.toLowerCase()) ?? null
  );
}

export const formatLatLon = (lat: number, lon: number) =>
  `${lat.toFixed(4)}, ${lon.toFixed(4)}`;

/**
 * Reduce the form to a site, or null when the active mode is not filled in
 * enough to give one. `airports` may be null while the airport list is still
 * loading; airport mode then resolves to null until it arrives.
 */
export function resolveLocation(
  info: ProjectInfoForm,
  places: PlacesIndex,
  airports: Airport[] | null
): ProjectLocation | null {
  switch (info.locationMode) {
    case 'coords': {
      if (coordinateError(info.latitude, info.longitude)) return null;
      const lat = info.latitude as number;
      const lon = info.longitude as number;
      return {
        latitude: lat,
        longitude: lon,
        label: `Coordinates ${formatLatLon(lat, lon)}`,
        source: 'coords',
        state: null
      };
    }
    case 'airport': {
      if (!airports) return null;
      const a = findAirport(info.airportCode, airports);
      if (!a) return null;
      return {
        latitude: a.latitude,
        longitude: a.longitude,
        label: airportLabel(a),
        source: 'airport',
        state: a.state || null
      };
    }
    case 'city':
    default: {
      const c = findCity(info.state, info.city, places);
      if (!c || c.latitude == null || c.longitude == null) return null;
      return {
        latitude: c.latitude,
        longitude: c.longitude,
        label: `${c.city}, ${info.state}`,
        source: 'city',
        state: info.state
      };
    }
  }
}

/** Short description of how the site was specified, for the report. */
export const LOCATION_MODE_LABELS: Record<ProjectInfoForm['locationMode'], string> = {
  city: 'City / state (Census place centroid)',
  coords: 'Latitude / longitude (entered or placed on map)',
  airport: 'Airport identifier'
};
