/**
 * PCAST version and calculation provenance — the single source of truth.
 *
 * A report leaves the building and gets filed. Years later someone has to be
 * able to answer "which calculations produced this number, and when did they
 * become the calculations?" — so every version string shown on screen or
 * printed in a PDF is read from this file and nowhere else.
 *
 * ---------------------------------------------------------------------------
 * HOW TO BUMP A VERSION
 * ---------------------------------------------------------------------------
 * 1. Did the change alter a computed result — a formula, a coefficient, a
 *    default, an integration scheme, a convergence criterion, a unit
 *    conversion in the numerics? If not, only APP_VERSION moves (step 5).
 *
 * 2. Bump the `version` and `date` of every module in CALC_MODULES that
 *    changed. Use semver against the *numbers the module returns*:
 *      major — results change for essentially every project (new model,
 *              re-derived governing equation, changed sign convention)
 *      minor — results change for some projects, or a new capability is added
 *              (new cement system, new boundary condition, new output)
 *      patch — a bug fix that corrects results in a narrow case, or a change
 *              that cannot alter results at all (refactor, added test)
 *
 * 3. Bump CALC_VERSION to the largest step taken by any module in step 2, and
 *    set CALC_VERSION_DATE to today (ISO, yyyy-mm-dd).
 *
 * 4. Add a new entry at the TOP of CALC_CHANGELOG describing the change. This
 *    entry is what a reviewer reads to decide whether an old report is still
 *    valid, so write it for them and not for the next developer: say what
 *    changed about the answer, not what changed about the code.
 *
 * 5. Bump APP_VERSION for any release, and keep the `version` field in
 *    package.json equal to it.
 *
 * `src/lib/__tests__/version.test.ts` enforces the mechanical half of the
 * above (formats, ordering, package.json agreement, changelog completeness),
 * so a half-finished bump fails `npm run test` rather than shipping.
 */

/** Release version of the web application as a whole. Mirrors package.json. */
export const APP_VERSION = '1.6.0';

/**
 * Version of the design-calculation methodology — the number that makes a
 * printed report reproducible. Changes only when computed results can change.
 */
export const CALC_VERSION = '3.0.0';

/** ISO date (yyyy-mm-dd) on which CALC_VERSION took effect. */
export const CALC_VERSION_DATE = '2026-12-09';

// ---------------------------------------------------------------------------
// Calculation modules
// ---------------------------------------------------------------------------

export type CalcModuleId = 'maturity' | 'thermal' | 'stress';

export interface CalcModule {
  id: CalcModuleId;
  /** Name used in the report and on the About tab. */
  label: string;
  /** Semver of this module's results. */
  version: string;
  /** ISO date (yyyy-mm-dd) this module version took effect. */
  date: string;
  /** Where the methodology comes from, for the reader checking it. */
  basis: string;
  /** Path of the implementation, for the reader checking the code. */
  source: string;
}

/**
 * One entry per independently versioned calculation. A report cites the
 * modules it actually used, so a project that never ran the stress analysis is
 * not implicitly claiming a stress-model version.
 */
export const CALC_MODULES: Record<CalcModuleId, CalcModule> = {
  maturity: {
    id: 'maturity',
    label: 'Concrete Maturity & Early Strength',
    version: '1.1.0',
    date: '2026-12-09',
    basis:
      'Exponential hydration model (Schindler & Folliard) with cement-system coefficients, ' +
      'equivalent-age maturity, ACI compressive-to-tensile strength development, and ' +
      'fracture toughness from the w/cm–age relation.',
    source: 'src/lib/models/hydration/concreteMaturity.ts'
  },
  thermal: {
    id: 'thermal',
    label: 'Thermal Gradient (ILLITHERM)',
    version: '1.1.0',
    date: '2026-12-07',
    basis:
      'One-dimensional finite-element heat transfer through the slab and supporting layers ' +
      'with a hydration heat source and a radiative/convective surface boundary, converted ' +
      'from the ILLITHERM procedure of the original spreadsheet methodology.',
    source: 'src/lib/models/illitherm/'
  },
  stress: {
    id: 'stress',
    label: 'Early-Age Stress & Creep',
    version: '3.0.0',
    date: '2026-12-09',
    basis:
      'Plate-strip-on-elastic-foundation stress analysis (interior stresses) with a ' +
      'creep-compliance pseudo-load transform, saw-cut joint restraint and mode-I stress ' +
      'intensity, stress release at the saw-cut, crack and joint activation, and an ' +
      'hour-by-hour cracking, joint-activation and saw-cut-timing check.',
    source: 'src/lib/models/stress/'
  }
};

/** Fixed display order: the order the analyses run and are reported in. */
export const CALC_MODULE_LIST: CalcModule[] = [
  CALC_MODULES.maturity,
  CALC_MODULES.thermal,
  CALC_MODULES.stress
];

// ---------------------------------------------------------------------------
// Changelog
// ---------------------------------------------------------------------------

export interface CalcChangelogEntry {
  version: string;
  /** ISO date (yyyy-mm-dd) the version took effect. */
  date: string;
  /** Modules whose results this entry moved. Empty for provenance-only releases. */
  modules: CalcModuleId[];
  /** One line, for the table on the About tab and in the report. */
  summary: string;
  /** What a reviewer needs to know to judge whether an older report still holds. */
  changes: string[];
}

/**
 * Newest first. CALC_CHANGELOG[0] must match CALC_VERSION / CALC_VERSION_DATE.
 */
export const CALC_CHANGELOG: CalcChangelogEntry[] = [
  {
    version: '3.0.0',
    date: '2026-12-09',
    modules: ['maturity', 'stress'],
    summary:
      'Stress analysis corrected and extended after an independent check of its theory: ' +
      'interior Poisson factors, corrected curling sign and joint mechanics, stress release ' +
      'at the saw-cut and crack, and a fracture-toughness check for the saw-cut joint.',
    changes: [
      'Stresses are now the slab-interior values. The fully-restrained axial stress is ' +
        'E·α·ΔT/(1−ν) (previously E·α·ΔT/(1−ν²)) and the fully-restrained curling stress is ' +
        'E·α·ΔTg/[2(1−ν)] (previously E·α·ΔTg/2). At ν = 0.15 the axial demand rises about 15% ' +
        'and the curling demand about 18%, for every project. The predicted natural-crack hour ' +
        'and the latest safe saw-cut time therefore move earlier, and a saw-cut risk rating can ' +
        'become more severe. Reports from earlier versions should be re-run.',
      'The sign of the curling stress was reversed and has been corrected: a top surface warmer ' +
        'than the bottom now puts the top fiber in compression and the bottom in tension. In ' +
        'earlier reports the top-fiber and bottom-fiber stress curves are interchanged. The ' +
        'governing (most tensile) stress, and so the crack hour, was not affected by this error. ' +
        'The stress intensity KI was affected: the curling part entered with the wrong sign, so ' +
        'KI was understated whenever the slab was cooling with a cooler top surface (night-time).',
      'Making the saw-cut, a natural crack, and the joint cracking through now release the ' +
        'stress that had built up beforehand. Earlier versions changed only how later stress ' +
        'increments were computed, so the stress accumulated while the slab was continuous was ' +
        'carried unchanged to the end of the analysis. Stresses, demand/capacity ratios, KI and ' +
        '"further cracking expected" warnings after the saw-cut or crack hour in earlier reports ' +
        'are not reliable.',
      'New check: after the saw-cut, the creep-adjusted KI at the saw-cut tip is compared each ' +
        'hour with the fracture toughness KIC from the maturity calculation. When KI reaches ' +
        'KIC the joint is taken to crack through and is analyzed as a free joint from that hour. ' +
        'Earlier versions kept the ligament under the saw-cut intact, and the slab almost fully ' +
        'restrained, for the whole analysis. The hour is reported as the joint-activation time.',
      'The curling stress of a panel with free or partly restrained ends was computed with the ' +
        'finite-length (Bradbury) factor applied the wrong way round: a free joint received the ' +
        'fully-restrained stress and a rigid joint the free-edge stress. This is corrected, and ' +
        'the cracked panel now uses the free-edge value. The end rotation of the panel used for ' +
        'the joint moment was also wrong for panels longer than about twice the radius of ' +
        'relative stiffness and has been re-derived. Both affect results after the saw-cut or ' +
        'crack only.',
      'The slab–base friction input is the dimensionless friction coefficient (default 1.5, ' +
        'ACPA EB204). Earlier versions used the number directly as a restraint stiffness in ' +
        'psi/in, which gave almost no friction restraint. It is now converted to a stiffness from ' +
        'the slab weight (150 pcf) with friction fully mobilized at 0.02 in of slip, about ' +
        '65 psi/in for a 10 in slab. Stresses in a jointed or cracked panel rise slightly; the ' +
        'continuous slab before the saw-cut is unaffected.',
      'The maturity calculation now also reports the fracture toughness KIC for each hour from ' +
        'set time onward. Its other results are unchanged.',
      'Not changed: the creep model, the modulus development, and the use of the mean ' +
        'temperature and top-to-bottom temperature difference as the thermal loads. Shrinkage is ' +
        'still not included.'
    ]
  },
  {
    version: '2.0.0',
    date: '2026-12-08',
    modules: ['stress'],
    summary:
      'Stress analysis re-aligned in time; latest safe saw-cut time and saw-cut risk added; all times are hours after placement.',
    changes: [
      'Corrected a one-hour misalignment in the stress analysis. Each hour paired the slab ' +
        'temperature profile from one hour earlier with the stiffness and tensile strength of ' +
        'the hour itself. Temperature, stiffness and strength are now taken at the same hour ' +
        'after placement. Stress, cracking-hour and saw-cut-verdict results change for every ' +
        'project; the size of the change depends on how fast the slab temperature moves around ' +
        'the set time and the crack hour. A predicted crack hour can move by up to an hour in ' +
        'either direction. Reports from earlier versions should be re-run.',
      'Every hour shown or printed is now whole hours after the placement start time entered on ' +
        'Project Info (0 = placement). Earlier versions numbered the stress, thermal, ' +
        'precipitation and evaporation hours from 1 at placement, so "hour 11" in an older ' +
        'report means 10 hours after placement, and those charts read one hour late. Maturity ' +
        'and weather offsets were already counted from 0 and are unchanged.',
      'New output: the latest safe saw-cut time, taken as one hour before the hour the slab is ' +
        'predicted to crack if it is never cut, with no other safety margin applied.',
      'New output: a Low / Moderate / High saw-cut timing risk, from the margin in hours between ' +
        'the planned saw-cut and the latest safe time (High if later; Moderate if less than 2 h ' +
        'earlier; Low otherwise or if no natural crack is predicted in the analysis window).',
      'The saw-cut time is now entered as whole hours after placement rather than as a clock ' +
        'time, and manual weather tables are numbered 0–71 hours after placement (previously ' +
        '1–72).'
    ]
  },
  {
    version: '1.2.0',
    date: '2026-12-08',
    modules: ['maturity', 'stress'],
    summary: 'Default mature modulus raised to 4,500,000 psi; out-of-range inputs are now refused.',
    changes: [
      'The default mature elastic modulus E used by the stress analysis is now 4,500,000 psi ' +
        '(previously 4,000,000 psi). Stress results change for every project that kept the ' +
        'default; a higher modulus gives proportionally higher early-age thermal stress. ' +
        'Projects that entered their own modulus are unaffected. The value used is printed in ' +
        'the report, so an older report can be checked against it.',
      'Inputs outside their allowed ranges are now refused instead of being run. In particular ' +
        'the w/cm limit of 0.37 to 0.45, previously stated but not enforced, is now enforced, ' +
        'and a compressive-strength development curve whose strength decreases with age, or ' +
        'that repeats an age, is rejected. Before this version such a curve was interpolated ' +
        'as entered. Results for valid inputs are unchanged.',
      'The coefficient of thermal expansion is now entered in units of 10^-6 per degree. The ' +
        'stored value and the calculation are unchanged.'
    ]
  },
  {
    version: '1.1.0',
    date: '2026-12-07',
    modules: ['thermal', 'stress'],
    summary: 'Climate normals are inverse-distance weighted to the project site.',
    changes: [
      'When climate normals are used, the hourly air temperature, wind speed and cloud cover ' +
        'driving the thermal and stress analyses are now the inverse-distance-weighted ' +
        '(power 2) mean of the three nearest NOAA normals stations, evaluated at the project ' +
        'coordinates. Previously the nearest station alone was used. Results change for every ' +
        'normals-based project unless one station is within 0.1 km of the site; the size of the ' +
        'change depends on how much the three stations differ.',
      'Projects run on the live NWS forecast are unaffected: the forecast was, and still is, ' +
        'taken at the project coordinates directly.',
      'The maturity and early-strength calculation does not use the weather series and is ' +
        'unchanged.'
    ]
  },
  {
    version: '1.0.0',
    date: '2026-08-12',
    modules: ['maturity', 'thermal', 'stress'],
    summary: 'First tracked version of the design calculations.',
    changes: [
      'Baseline for calculation versioning. All three analyses — maturity and early ' +
        'strength, thermal gradient, and early-age stress and creep — are recorded at ' +
        'version 1.0.0 as of this date.',
      'Reports generated before this date carry no calculation version. Their provenance ' +
        'can only be established from the repository history at github.com/ArmenAmirkhanian/PCAST ' +
        'and they should not be assumed to match current results.'
    ]
  }
];

// ---------------------------------------------------------------------------
// Display helpers
// ---------------------------------------------------------------------------

/**
 * 'yyyy-mm-dd' → '12 August 2026'. Built from the parts rather than parsed, so
 * a date never slips a day depending on the reader's timezone.
 */
export function formatVersionDate(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number);
  const monthName = new Date(Date.UTC(2000, month - 1, 1)).toLocaleDateString('en-US', {
    month: 'long',
    timeZone: 'UTC'
  });
  return `${day} ${monthName} ${year}`;
}

/** "Calculations v1.0.0 (12 August 2026)" — the short form used in footers. */
export const CALC_STAMP = `Calculations v${CALC_VERSION} (${formatVersionDate(CALC_VERSION_DATE)})`;

/** "PCAST v1.0.0 · Calculations v1.0.0 (12 August 2026)" — headers and covers. */
export const VERSION_STAMP = `PCAST v${APP_VERSION} · ${CALC_STAMP}`;

/** "Concrete Maturity & Early Strength v1.0.0 (12 August 2026)" — section tags. */
export function moduleStamp(id: CalcModuleId): string {
  const m = CALC_MODULES[id];
  return `${m.label} v${m.version} (${formatVersionDate(m.date)})`;
}
