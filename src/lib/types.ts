export type UnitSystem = 'us' | 'metric';

/**
 * How the project site is specified on the Project Info tab.
 *   city    — a Census place from places-index (state + city name)
 *   coords  — latitude/longitude typed in, or placed by clicking the map
 *   airport — an FAA, IATA or ICAO airport identifier from airports-index
 */
export type LocationMode = 'city' | 'coords' | 'airport';

/**
 * Inputs that define the analysis. Any change here invalidates the weather
 * lookup on the Environment tab, so descriptive fields that do not affect the
 * calculation live in `ProjectDetails` instead.
 */
export type ProjectInfoForm = {
  locationMode: LocationMode;
  state: string;        // USPS abbreviation (e.g., "AL"); city mode
  city: string;         // must match places-index for selected state; city mode
  latitude: number|'';  // decimal degrees, north positive; coords mode
  longitude: number|''; // decimal degrees, east positive (US is negative); coords mode
  airportCode: string;  // FAA LID, IATA or ICAO identifier; airport mode
  date: string;         // yyyy-mm-dd; past dates allowed (normals only)
  startHour: string;    // "05:00" (24h, whole hours only)
  /**
   * Temperature of the fresh concrete as placed at the start of paving
   * (ASTM C1064, at discharge), canonical °F. Required: it is the initial
   * concrete temperature of the thermal model, the curing temperature of the
   * maturity/set-time model, and the concrete temperature of the ACI 305R
   * evaporation check.
   *
   * There was also a "construction start temperature" here, used only as a
   * fallback when this was blank. TAC comment G-51 found it ambiguous (it read
   * as an air temperature, which comes from the weather data), so it was
   * removed in v1.3.0.
   */
  deliveryTempF: number|'';
};

/** Project identification. Descriptive only: printed on the report, never read by a model. */
export type ProjectDetails = {
  name: string;
  number: string;
  client: string;
  preparedBy: string;
  description: string;
};

export type CityLocation = {
  city: string;
  latitude: number | null;
  longitude: number | null;
};

export type PlacesIndex = Record<string, CityLocation[]>;

/** One row of src/lib/data/airports-index.json (see scripts/build-airports-index.mjs). */
export type Airport = {
  /** FAA location identifier (or IATA where the FAA one is absent). */
  code: string;
  /** IATA code, only when it differs from `code`. */
  iata?: string;
  /** ICAO code, only when it differs from `code`. */
  icao?: string;
  name: string;
  city: string;
  state: string;
  latitude: number;
  longitude: number;
};

/** The project site, resolved from whichever input mode is in use. */
export type ProjectLocation = {
  latitude: number;
  longitude: number;
  /** Human-readable description, e.g. "Tuscaloosa, AL" or "TCL – Tuscaloosa National Airport". */
  label: string;
  /** The mode that produced it. */
  source: LocationMode;
  /** USPS state abbreviation when known (city and airport modes). */
  state: string | null;
};

export type HydrationModel = 'bentz' | 'schindler-folliard';

/** How the user specifies compressive strength on the Materials tab. */
export type StrengthInputMode = 'fc28' | 'curve';

/** ACI compressive→tensile preset; 'custom' lets the user set the coefficient. */
export type TensilePreset = 'mor' | 'split' | 'custom';

/** One point of a user-entered strength development curve. */
export type StrengthCurvePoint = {
  ageDays: number | '';
  /** Compressive strength, canonical psi (UI converts to/from MPa for display) */
  fcPsi: number | '';
};

export type MaterialsForm = {
  cementType: 'Type I/II' | 'Type I/II with 5% limestone';
  scm: 'None' | '25% C Ash' | '25% F ash' | '25% slag';
  waterCementRatio: number | '';
  curing: 'Curing Compound' | 'No Curing Compound';
  hydrationModel: HydrationModel | null;
  hydrationModelInputs: Record<string, number | ''>;
  /** 28-day single value vs development curve */
  strengthInputMode: StrengthInputMode;
  /** 28-day compressive strength, canonical psi (mode 'fc28') */
  fc28Psi: number | '';
  /** Development curve points (mode 'curve'); ages in days, f'c canonical psi */
  strengthCurve: StrengthCurvePoint[];
  /** ACI compressive→tensile preset */
  tensilePreset: TensilePreset;
  /** ACI coefficient C in f_t = C·√f'c (psi) */
  tensileCoeff: number;
};

export type SlabLayoutForm = {
  thickness: number | '';    // canonical internal units: inches
  jointSpacing: number | ''; // canonical internal units: feet
  /** Expected saw-cut, whole hours after placement (Project Info start time). */
  sawCutHoursAfter: number | '';
  jointType: 'Aggregate Interlock' | 'Aggregate Interlock with Dowels';
  baseType: string;
};

/**
 * Which environmental dataset drives the 72-hour window.
 *
 * `normals` — NOAA 1991–2020 hourly climate normals, always available.
 * `forecast` — live NWS gridded forecast, offered only when NWS has actually
 * issued data spanning the window (see `assessCoverage` in
 * `$lib/server/nws-parse`). The Environment tab measures this on entry rather
 * than inferring it from the calendar.
 */
/**
 * Which dataset drives the analysis.
 *   normals  — NOAA 1991–2020 hourly climate normals, IDW-blended to the site
 *   forecast — NWS gridded 72-hour forecast at the site
 *   manual   — a 72-hour table the user typed or pasted (TAC comment F-45)
 */
export type WeatherSource = 'normals' | 'forecast' | 'manual';

/** Label for the active source, used on the Results, Stress and report pages. */
export const WEATHER_SOURCE_LABELS: Record<WeatherSource, string> = {
  normals: 'NOAA climate normals (1991–2020), inverse-distance weighted to the site',
  forecast: 'Live NOAA/NWS 72-hour forecast',
  manual: 'User-supplied hourly data (entered on the Environment tab)'
};

export type WeatherStation = {
  stationId: number;
  ghcnId: string | null;
  name: string | null;
  latitude: number | null;
  longitude: number | null;
  elevation: number | null;
  distanceKm: number;
  /**
   * Normals only: this station's inverse-distance weight in the project-site
   * series (0–1, summing to 1 across stations). Null for the forecast grid point.
   */
  weight?: number | null;
};
