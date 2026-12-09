import { writable } from 'svelte/store';
import type {
  ProjectInfoForm,
  ProjectDetails,
  MaterialsForm,
  SlabLayoutForm,
  WeatherStation,
  WeatherSource
} from '$lib/types';
import type { HydrationModel } from '$lib/types';
import type { ModelOutput } from '$lib/models/illitherm/types';
import type { StressOutput, CreepModel } from '$lib/models/stress/types';
import type { SawCutWindow } from '$lib/models/stress/sawcut';
import type { SubgradeInputMode } from '$lib/models/stress/subgrade';
import { localTodayISO } from '$lib/utils/time';

// Local, not UTC — `toISOString()` would already read as tomorrow for a US
// user in the evening, which breaks the today/tomorrow forecast gate.
const todayISO = localTodayISO();

export const projectInfo = writable<ProjectInfoForm>({
  locationMode: 'city',
  state: '',
  city: '',
  latitude: '',
  longitude: '',
  airportCode: '',
  date: todayISO,
  startHour: '',
  deliveryTempF: ''
});

// convenience setter
export function updateProjectInfo(patch: Partial<ProjectInfoForm>) {
  projectInfo.update((f) => ({ ...f, ...patch }));
}

/**
 * Project identification. Kept out of `projectInfo` on purpose: the
 * Environment tab discards its weather lookup whenever `projectInfo` changes,
 * and typing a project name must not do that.
 */
export const projectDetails = writable<ProjectDetails>({
  name: '',
  number: '',
  client: '',
  preparedBy: '',
  description: ''
});

export function updateProjectDetails(patch: Partial<ProjectDetails>) {
  projectDetails.update((d) => ({ ...d, ...patch }));
}

export const materials = writable<MaterialsForm>({
  cementType: 'Type I/II',
  scm: 'None',
  waterCementRatio: '',
  curing: 'Curing Compound',
  hydrationModel: null,
  hydrationModelInputs: {},
  strengthInputMode: 'fc28',
  fc28Psi: '',
  strengthCurve: [
    { ageDays: '', fcPsi: '' },
    { ageDays: '', fcPsi: '' },
    { ageDays: '', fcPsi: '' }
  ],
  tensilePreset: 'mor',
  tensileCoeff: 7.5
});

export function updateMaterials(patch: Partial<MaterialsForm>) {
  materials.update((m) => ({ ...m, ...patch }));
}

export const slabLayout = writable<SlabLayoutForm>({
  thickness: '',
  jointSpacing: '',
  sawCutHoursAfter: '',
  jointType: 'Aggregate Interlock',
  baseType: 'Granular'
});

export function updateSlabLayout(patch: Partial<SlabLayoutForm>) {
  slabLayout.update((s) => ({ ...s, ...patch }));
}

export const weatherStations = writable<WeatherStation[]>([]);

/**
 * Which environmental dataset the Environment tab last populated. Read by the
 * report so a PDF can never be misread as normals-based when it is not.
 */
export const weatherSource = writable<WeatherSource>('normals');

/** Provenance for the live-forecast path; null whenever normals are in use. */
export type ForecastMetaSnapshot = {
  gridId: string;
  gridX: number;
  gridY: number;
  timeZone: string;
  updateTime: string | null;
  elevationM: number | null;
  requestedStart: string;
  forecastStart: string;
  estimatedLeadingHours: number;
  sourceUrls: { points: string; gridpoint: string };
};

export const forecastMeta = writable<ForecastMetaSnapshot | null>(null);

export const chartImages = writable<{
  temp: string;
  wind: string;
  cloud: string;
  rh: string;
}>({
  temp: '',
  wind: '',
  cloud: '',
  rh: ''
});

export const hydrationModelResults = writable<Partial<Record<HydrationModel, Record<string, number>>>>({});

export type BentzPoint = { t: number; alpha: number };
export const bentzSeries = writable<BentzPoint[] | null>(null);

export type MaturityPoint = {
  hour: number;
  equivalentAge: number;
  degreeOfHydration: number;
  heatOfHydration: number;
  /** Tensile strength (psi) when compressive input supplied, else KIC strength */
  strength: number;
  /** Age-appropriate compressive strength (psi); present only with f'c input */
  compressiveStrength?: number;
  /** Fracture toughness K_IC (MPa·√m) from set time onward; drives joint activation */
  kic?: number;
};
export const maturityResultsStore = writable<MaturityPoint[] | null>(null);

export type WeatherHourlyRow = {
  offsetHr: number;
  year: number;
  month: number;
  day: number;
  hour: number;
  airTempC: number;
  windMps: number;
  cloudPct: number | null;
  /**
   * Dew point (°C). From HLY-DEWP-NORMAL (normals), the NWS `dewpoint` series
   * (forecast), or derived from the entered RH (manual). Null when the source
   * has none for this hour. Not read by the thermal or stress models.
   */
  dewPointC?: number | null;
  /**
   * Relative humidity (%). NWS `relativeHumidity` on the forecast path, derived
   * from temperature and dew point on the normals path, as entered on the
   * manual path. Feeds the ACI 305R evaporation check only.
   */
  rhPct?: number | null;
  /**
   * Forecast rows only: probability of precipitation (%). Not a thermal-model
   * input — the model has no rainfall term — but it is what flags the hours
   * whose results the user must not trust. See `$lib/utils/precip`.
   */
  precipProbPct?: number | null;
  /**
   * Forecast rows only: quantitative precipitation (mm), issued by NWS as a
   * multi-hour block total repeated across each hour of the block.
   */
  precipAmountMm?: number | null;
  /**
   * Forecast rows only: the value was held over rather than read directly —
   * either the start precedes the first forecast hour or the series had a gap.
   */
  estimated?: boolean;
};

export const weatherHourlyData = writable<WeatherHourlyRow[]>([]);
export const thermalGradientResults = writable<ModelOutput | null>(null);

/**
 * Hours the gradient profile is plotted at, as chosen on the Results tab.
 *
 * Lives here rather than inside the chart component so the report can plot the
 * same curves the user is looking at. A hard-coded set in the report would
 * silently disagree with the screen the moment the user changed the selection.
 */
/** Hours after placement plotted by default; 71 is the last computed profile. */
export const DEFAULT_THERMAL_DISPLAY_HOURS = [0, 6, 12, 24, 48, 71];
export const thermalDisplayHours = writable<number[]>([...DEFAULT_THERMAL_DISPLAY_HOURS]);

// ---------------------------------------------------------------------------
// Stress & creep analysis
// ---------------------------------------------------------------------------

/**
 * User-editable parameters for the stress & creep analysis that are not
 * captured elsewhere in the app. Canonical (US/Imperial) units.
 */
export type StressParamsForm = {
  /** Poisson's ratio (dimensionless) */
  poissonRatio: number;
  /** Coefficient of thermal expansion (1/°F) */
  coteF: number;
  /** How subgrade support is entered: k directly, or M_R / CBR converted to k (AASHTO 1993) */
  subgradeInput: SubgradeInputMode;
  /** Modulus of subgrade reaction k (psi/in), as entered directly. The model
   *  receives effectiveKValue(...) from $lib/models/stress/subgrade instead. */
  kValue: number;
  /** Subgrade resilient modulus M_R (psi) */
  subgradeMrPsi: number;
  /** Subgrade soaked CBR (%) */
  subgradeCbr: number;
  /** Slab–base friction coefficient μ (dimensionless; converted to k_h in psi/in
   *  by $lib/models/stress/friction before the model runs) */
  frictionCoefficient: number;
  /** Fully-hydrated / 28-day elastic modulus (psi) */
  matureModulusPsi: number;
  /** Normalized sawcut depth α = a/h (0–1); empty = free joint */
  sawcutNormalized: number | '';
  /** Creep coefficient multiplier a1 */
  creepA1: number;
  /** Bounded aging-modulus model that feeds the creep compliance kernel */
  creepModel: CreepModel;
  /** Aging coefficient χ for the AEMM model (Trost/Bažant; 0.6–0.9) */
  agingCoefficient: number;
  /** CEB-FIP/EC2 cement-type coefficient s (rapid 0.20 / normal 0.25 / slow 0.38) */
  cebFipS: number;
};

export const DEFAULT_STRESS_PARAMS: StressParamsForm = {
  poissonRatio:        0.15,
  coteF:               5.5e-6,
  subgradeInput:       'k',
  kValue:              200,
  subgradeMrPsi:       4000,
  subgradeCbr:         3,
  frictionCoefficient: 1.5,
  matureModulusPsi:    4_500_000,
  sawcutNormalized:    0.25,
  creepA1:             1,
  creepModel:          'hydration',
  agingCoefficient:    0.8,
  cebFipS:             0.25,
};

export const stressParams = writable<StressParamsForm>({ ...DEFAULT_STRESS_PARAMS });

export function updateStressParams(patch: Partial<StressParamsForm>) {
  stressParams.update((s) => ({ ...s, ...patch }));
}

export const stressResults = writable<StressOutput | null>(null);

/**
 * Latest safe saw-cut time and Low/Moderate/High rating, set alongside
 * `stressResults` by the Analysis tab (see $lib/models/stress/sawcut.ts).
 */
export const sawCutWindow = writable<SawCutWindow | null>(null);