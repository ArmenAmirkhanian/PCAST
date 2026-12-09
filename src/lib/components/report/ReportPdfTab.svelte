<script lang="ts">
  import { get } from 'svelte/store';
  import { onMount, tick } from 'svelte';
  import { browser } from '$app/environment';
  import {
    projectInfo,
    projectDetails,
    materials,
    slabLayout,
    weatherStations,
    chartImages,
    hydrationModelResults,
    maturityResultsStore,
    bentzSeries,
    thermalGradientResults,
    stressResults,
    sawCutWindow,
    stressParams,
    weatherSource,
    forecastMeta,
    weatherHourlyData,
    thermalDisplayHours
  } from '$lib/stores/form';
  import { site, allPoints } from '$lib/stores/stations';
  import { HYDRATION_MODEL_NAMES, MODEL_VARIABLES, WC_NOTE_MODELS, MODEL_RESULT_LABELS } from '$lib/hydration-models';
  import type { HydrationModel } from '$lib/types';
  import { unitSystem, valueDp } from '$lib/stores/units';
  import { effectiveKValue, mrFromCbr } from '$lib/models/stress/subgrade';
  import StaticMapView from '$lib/components/report/StaticMapView.svelte';
  import { projectLocation } from '$lib/stores/location';
  import { LOCATION_MODE_LABELS } from '$lib/location';
  import { isPastLocalDate, describeHour, clockAfterPlacement } from '$lib/utils/time';
  import type { SawCutRisk } from '$lib/models/stress/sawcut';
  import { IDW_POWER } from '$lib/utils/idw';
  import { hourColor, hourDash, hourLabelAnnotations } from '$lib/utils/thermalProfileChart';
  import { isRainHour, rainPeriods, rainHourCount, rainSpanLabel, type RainPeriod } from '$lib/utils/precip';
  import { WEATHER_SOURCE_LABELS } from '$lib/types';
  import { evaporationAssessment } from '$lib/stores/evaporation';
  import {
    EVAP_CAUTION_KG,
    EVAP_LIMIT_KG,
    EVAP_WINDOW_HOURS,
    KG_M2_H_TO_LB_FT2_H,
    hourSpanLabel
  } from '$lib/utils/evaporation';
  import {
    DISCLAIMER_PARAGRAPHS,
    ORIGINAL_WORK,
    ORIGINAL_CONTRIBUTORS,
    WEBAPP_DEVELOPMENT,
    FUNDING_ACKNOWLEDGMENT,
    DATA_SOURCES
  } from '$lib/content/legal';
  // Version numbers are maintained in one place and read from there by both
  // this report and the About tab — see $lib/version.ts.
  import {
    APP_VERSION,
    CALC_VERSION,
    CALC_VERSION_DATE,
    CALC_MODULES,
    CALC_CHANGELOG,
    CALC_STAMP,
    formatVersionDate,
    type CalcModuleId
  } from '$lib/version';
  import { BUILD_ID } from '$lib/build-info';

  export let hydrationModelEquations: Record<string, string>;
  export let analysisNarratives: Record<string, string>;
  /** True while the Report PDF tab is the visible tab (see routes/+page.svelte). */
  export let active = false;

  let paperPreview: HTMLDivElement;
  let isGenerating = false;

  // Unit conversion constants (results are computed in US canonical units)
  const PSI_TO_MPA = 0.00689476;
  const KI_US_TO_SI = 0.00109877; // psi·in^0.5 → MPa·m^0.5

  // Helper to format values or show "Not specified"
  function formatValue(value: string | number | ''): string {
    if (value === '' || value === null || value === undefined) {
      return 'Not specified';
    }
    return String(value);
  }

  function formatCoord(value: number | null): string {
    return value === null ? 'Not specified' : value.toFixed(4);
  }

  function formatDate(dateStr: string): string {
    if (!dateStr) return 'Not specified';
    try {
      // Parse date components to avoid timezone issues
      const [year, month, day] = dateStr.split('-').map(Number);
      // Create date in local timezone (month is 0-indexed)
      const date = new Date(year, month - 1, day);
      return date.toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric'
      });
    } catch {
      return dateStr;
    }
  }

  function formatHour(hourStr: string): string {
    if (!hourStr) return 'Not specified';
    // Convert from 24-hour format (e.g., "14:00") to 12-hour format with AM/PM
    const [hours, minutes] = hourStr.split(':').map(Number);
    const period = hours >= 12 ? 'PM' : 'AM';
    const hour12 = hours % 12 || 12; // Convert 0 to 12 for midnight
    return `${hour12}:${minutes.toString().padStart(2, '0')} ${period}`;
  }

  function formatTemp(temp: number | ''): string {
    if (temp === '') return 'Not specified';
    if (snap.unitSystem !== 'us') {
      return `${Math.round((temp as number - 32) * 5 / 9)}°C`;
    }
    return `${temp}°F`;
  }

  function formatWaterCementRatio(ratio: number | ''): string {
    if (ratio === '') return 'Not specified';
    return String(ratio);
  }

  function formatCuring(curing: string): string {
    if (curing === 'Curing Compound') {
      return 'Curing compound in use.';
    } else if (curing === 'No Curing Compound') {
      return 'Curing compound not in use.';
    }
    return curing;
  }

  function formatElevation(elevation: number | null): string {
    if (elevation === null) return '—';
    if (snap.unitSystem === 'us') {
      return `${(elevation * 3.28084).toFixed(1)} ft`;
    }
    return `${elevation.toFixed(1)} m`;
  }

  function formatDistance(distance: number): string {
    if (snap.unitSystem === 'us') {
      return `${(distance * 0.621371).toFixed(1)} mi`;
    }
    return `${distance.toFixed(1)} km`;
  }

  // Get current date formatted
  function getFormattedDate(when: Date): string {
    return when.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
  }

  /** Generation instant, to the minute — the report is an auditable record. */
  function getFormattedDateTime(when: Date): string {
    return when.toLocaleString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short'
    });
  }

  // Snapshot of all store values — only updated when the user clicks "Update PDF".
  // The preview renders from this snapshot so it never changes on its own.
  function buildSnapshot() {
    const pi = get(projectInfo);
    const ap = get(allPoints);
    return {
      // Stamped when the user clicks "Update PDF", not when the preview
      // re-renders, so the printed date is the date of the results shown.
      generatedAt: new Date(),
      projectInfo: { ...pi },
      projectDetails: { ...get(projectDetails) },
      materials: { ...get(materials) },
      slabLayout: { ...get(slabLayout) },
      weatherStations: [...get(weatherStations)],
      weatherSource: get(weatherSource),
      forecastMeta: get(forecastMeta),
      weatherHourly: [...get(weatherHourlyData)],
      evaporation: get(evaporationAssessment),
      thermalHours: [...get(thermalDisplayHours)],
      chartImages: { ...get(chartImages) },
      hydrationModelResults: { ...get(hydrationModelResults) },
      maturity: get(maturityResultsStore),
      bentz: get(bentzSeries),
      thermal: get(thermalGradientResults),
      stress: get(stressResults),
      sawCutWindow: get(sawCutWindow),
      stressParams: { ...get(stressParams) },
      site: get(site),
      allPoints: ap ? [...ap] : [],
      unitSystem: get(unitSystem),
      selectedLocation: get(projectLocation),
      // Judged when the snapshot is taken: whether the start was already past
      // at the time the results being printed were produced.
      pastStart: isPastLocalDate(pi.date)
    };
  }

  let snap = buildSnapshot();
  let isDirty = false;

  // Captured PNG data URLs for the analysis charts (rendered offscreen, see
  // generateCharts). Empty string until the matching model has been run and the
  // user has clicked "Update PDF".
  let analysisCharts = {
    doh: '',
    heat: '',
    strength: '',
    thermal: '',
    stressDev: '',
    stressFibre: '',
    stressKI: ''
  };

  // Offscreen Plotly render targets (kept out of the printed paper-preview).
  let offDoh: HTMLDivElement;
  let offHeat: HTMLDivElement;
  let offStrength: HTMLDivElement;
  let offThermal: HTMLDivElement;
  let offStressDev: HTMLDivElement;
  let offStressFibre: HTMLDivElement;
  let offStressKI: HTMLDivElement;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let Plotly: any = null;

  // Mark the button dirty whenever any input store changes after mount.
  onMount(() => {
    const stores = [
      projectInfo, projectDetails, projectLocation, materials, slabLayout, weatherStations, weatherSource,
      forecastMeta, weatherHourlyData, evaporationAssessment, thermalDisplayHours, chartImages,
      hydrationModelResults, maturityResultsStore, bentzSeries,
      thermalGradientResults, stressResults, sawCutWindow, stressParams,
      unitSystem, site, allPoints
    ];
    const unsubs = stores.map((s) => s.subscribe(() => { isDirty = true; }));
    // Each subscribe fires immediately with the current value — reset so we
    // only flash after the user actually changes something.
    isDirty = false;
    // Render any analysis charts that already have data on mount.
    generateCharts();
    return () => unsubs.forEach((u) => u());
  });

  async function updatePdf() {
    snap = buildSnapshot();
    isDirty = false;
    await generateCharts();
  }

  // This tab is mounted, hidden, when the page loads, so the snapshot taken
  // then holds the start-up (empty) inputs. Refresh it whenever the tab is
  // opened after an input has changed, so nobody downloads a stale report for
  // want of clicking "Update PDF" (TAC #83/#84). The button stays for
  // refreshing while the tab is already open.
  $: if (active && isDirty && !isGenerating) updatePdf();

  // ── Theory narratives, paginated to fit the fixed 11-in page ──────────────
  // A report page is a fixed-height box with overflow hidden, so a narrative
  // longer than one page used to be cut off at the page bottom (TAC #87). The
  // narratives are therefore measured in an offscreen copy and split at
  // paragraph boundaries over as many pages as they need. Measured in the
  // reader's browser because the length depends on the fonts it has.
  const NARRATIVE_KEYS = ['maturityTheory', 'thermalGradientTheory', 'stressCreepTheory'] as const;
  type NarrativeKey = (typeof NARRATIVE_KEYS)[number];
  /** Usable narrative height below the page title, rule and module stamp
   *  (about 741 px at 96 dpi), less a margin for rounding and font metrics. */
  const NARRATIVE_BUDGET_PX = 715;
  let narrativeMeasure: HTMLDivElement;
  let narrativePages: Record<NarrativeKey, string[]> = Object.fromEntries(
    NARRATIVE_KEYS.map((k) => [k, [analysisNarratives[k] ?? '']])
  ) as Record<NarrativeKey, string[]>;

  /** Page-order key of page `i` of a narrative whose first page is `base`. */
  const narrativePageKey = (base: string, i: number) => (i === 0 ? base : `${base}${i + 1}`);

  function isDisplayEquation(el: Element | undefined): boolean {
    return !!el && el.querySelector('.katex-display') !== null && (el.textContent ?? '').trim().length > 0
      && el.childNodes.length === 1;
  }

  function paginateNarratives() {
    if (!narrativeMeasure) return;
    const next = { ...narrativePages };
    let changed = false;
    for (const host of narrativeMeasure.querySelectorAll<HTMLElement>('[data-narrative]')) {
      const key = host.dataset.narrative as NarrativeKey;
      const paras = Array.from(host.children) as HTMLElement[];
      // Hidden tab: nothing is laid out yet, so there is nothing to measure.
      if (!paras.length || host.scrollHeight === 0) return;
      // Each paragraph's height including its bottom margin.
      const heights = paras.map((el, i) =>
        (i + 1 < paras.length ? paras[i + 1].offsetTop : host.scrollHeight) - el.offsetTop
      );
      const pages: string[][] = [[]];
      let used = 0;
      paras.forEach((el, i) => {
        // Keep a lead-in paragraph on the same page as the equation it introduces.
        const need = heights[i] + (isDisplayEquation(paras[i + 1]) ? heights[i + 1] : 0);
        if (used > 0 && used + need > NARRATIVE_BUDGET_PX && !isDisplayEquation(el)) {
          pages.push([]);
          used = 0;
        }
        pages[pages.length - 1].push(el.outerHTML);
        used += heights[i];
      });
      const html = pages.map((pg) => pg.join('\n'));
      if (html.join('\u0000') !== next[key].join('\u0000')) {
        next[key] = html;
        changed = true;
      }
    }
    if (changed) narrativePages = next;
  }

  // Re-measure whenever the tab is shown (it is display:none until then).
  $: if (active && narrativeMeasure) {
    tick()
      .then(() => (document.fonts ? document.fonts.ready : undefined))
      .then(paginateNarratives);
  }

  // These depend on snap.unitSystem so must come after snap is declared.
  // thickness is canonical inches; spacing is canonical feet.
  // valueDp infers the user's intended precision from the canonical value.
  function formatThickness(thickness: number | ''): string {
    if (thickness === '') return 'Not specified';
    if (snap.unitSystem === 'us') return `${thickness} in`;
    const dp = valueDp(thickness as number);
    return `${parseFloat(((thickness as number) * 25.4).toFixed(dp))} mm`;
  }

  function formatJointSpacing(spacing: number | ''): string {
    if (spacing === '') return 'Not specified';
    if (snap.unitSystem === 'us') return `${spacing} ft`;
    const dp = valueDp(spacing as number);
    return `${parseFloat(((spacing as number) * 0.3048).toFixed(dp))} m`;
  }

  function fmt(n: number): string {
    const abs = Math.abs(n);
    if (abs === 0) return '0';
    if (abs >= 0.001 && abs < 100000) return parseFloat(n.toPrecision(4)).toString();
    return n.toExponential(3);
  }

  // Fixed-decimal formatter for the analysis result tables.
  function fmtFixed(n: number, dp = 1): string {
    if (!Number.isFinite(n)) return '—';
    if (n === 0) return '0';
    const abs = Math.abs(n);
    if (abs >= 1e5 || abs < 1e-3) return n.toExponential(2);
    return n.toFixed(dp);
  }

  function fmtInput(modelId: HydrationModel, key: string): string {
    const val = snap.materials.hydrationModelInputs[`${modelId}__${key}`];
    if (val === '' || val === undefined) return 'Not specified';
    return String(val);
  }

  // ── Concrete Maturity Model (the default; stored as hydrationModel === null) ──
  const CMM_NAME = 'Concrete Maturity Model (Schindler & Folliard)';
  const TENSILE_PRESET_LABELS: Record<string, string> = {
    mor: 'Modulus of rupture',
    split: 'Splitting tensile',
    custom: 'Custom'
  };
  function fmtStrengthPsi(psi: number | ''): string {
    if (psi === '' || !Number.isFinite(psi)) return 'Not specified';
    return us ? `${Math.round(psi).toLocaleString('en-US')} psi` : `${(psi * PSI_TO_MPA).toFixed(1)} MPa`;
  }
  $: cmmCurvePoints = snap.materials.strengthCurve.filter(
    (p) => typeof p.ageDays === 'number' && typeof p.fcPsi === 'number'
  ) as { ageDays: number; fcPsi: number }[];

  // ── Unit-aware display helpers for the analysis sections ──────────────────
  $: us = snap.unitSystem === 'us';
  $: stressUnit = us ? 'psi' : 'MPa';
  $: kiUnit = us ? 'psi·in½' : 'MPa·m½';
  $: tUnit = us ? '°F' : '°C';
  $: strengthUnit = us ? 'psi' : 'MPa';
  const toStress = (psi: number) => (us ? psi : psi * PSI_TO_MPA);
  const toKI = (v: number) => (us ? v : v * KI_US_TO_SI);
  const toDeltaT = (dF: number) => (us ? dF : (dF * 5) / 9);
  const tempDisplay = (c: number) => (us ? c * 1.8 + 32 : c);

  // Sample an hourly series so the printed table fits one page.
  function sampleEvery<T extends { hour: number }>(rows: T[] | null | undefined, step: number): T[] {
    if (!rows) return [];
    return rows.filter((r) => r.hour > 0 && r.hour % step === 0);
  }

  // ── Thermal-gradient profile summary (surface / mid / bottom + gradient) ──
  /**
   * The hours the Results-tab chart is showing, clamped to what was actually
   * computed. Read from the snapshot so the plotted profiles match the screen
   * rather than a fixed set the user may have changed away from.
   */
  function thermalHours(): number[] {
    const res = snap.thermal?.results ?? [];
    return [...(snap.thermalHours ?? [])]
      .filter((h) => h >= 0 && h < res.length)
      .sort((a, b) => a - b);
  }

  /**
   * Same hours, thinned so the printed table stays on one page. "Every hour"
   * is a reasonable thing to plot and an unreasonable thing to tabulate.
   */
  const TABLE_HOUR_LIMIT = 12;
  function thermalTableHours(): number[] {
    const hours = thermalHours();
    if (hours.length <= TABLE_HOUR_LIMIT) return hours;
    const step = Math.ceil(hours.length / TABLE_HOUR_LIMIT);
    return hours.filter((_, i) => i % step === 0);
  }

  type GradientRow = { hour: number; surface: number; mid: number; bottom: number; gradient: number };
  function thermalSummaryRows(): GradientRow[] {
    const res = snap.thermal?.results ?? [];
    if (!res.length) return [];
    return thermalTableHours().map((h) => {
      const temps = res[h].temps; // results[h] → h hours after placement
      const n = temps.length;
      const surfaceC = temps[0];
      const bottomC = temps[n - 1];
      const midC = temps[Math.floor((n - 1) / 2)];
      return {
        hour: h,
        surface: tempDisplay(surfaceC),
        mid: tempDisplay(midC),
        bottom: tempDisplay(bottomC),
        gradient: tempDisplay(surfaceC) - tempDisplay(bottomC)
      };
    });
  }

  // ── Stress analysis derived summaries ────────────────────────────────────
  $: stressStartHour = snap.stress?.hourlyResults?.[0]?.hour ?? null;
  $: alphaUltimate = (() => {
    const sf = snap.hydrationModelResults['schindler-folliard'];
    if (sf && typeof sf.alpha_u === 'number' && sf.alpha_u > 0) return sf.alpha_u;
    const series = snap.maturity ?? [];
    const maxAlpha = series.reduce((mx, r) => Math.max(mx, r.degreeOfHydration), 0);
    return maxAlpha > 0 ? maxAlpha : 0.87;
  })();
  $: peakTensile = (() => {
    const cr = snap.stress?.creepResults ?? [];
    let best = -Infinity;
    let hr = 0;
    for (const c of cr) {
      if (c.creepMaxTensile > best) { best = c.creepMaxTensile; hr = c.hour; }
    }
    return Number.isFinite(best) && cr.length ? { value: best, hour: hr } : null;
  })();
  // Saw-cut timing / natural-cracking verdict.
  $: crackCheck = snap.stress?.cracking ?? null;
  $: sawWindow = snap.stress ? snap.sawCutWindow : null;

  // ── Hours shown in the report ────────────────────────────────────────────
  // Every hour is whole hours after placement; a quoted time adds the clock.
  $: when = (hour: number) => describeHour(hour, snap.projectInfo.date, snap.projectInfo.startHour);
  /** The planned saw-cut as entered on the Slab Layout tab. */
  function formatSawCut(hoursAfter: number | ''): string {
    if (hoursAfter === '') return 'Not specified';
    const clock = clockAfterPlacement(snap.projectInfo.date, snap.projectInfo.startHour, hoursAfter);
    return `+${hoursAfter} hours after placement${clock ? ` (${clock})` : ''}`;
  }
  const RISK_LABEL: Record<SawCutRisk, string> = { low: 'Low', moderate: 'Moderate', high: 'High' };

  // ── Section availability + dynamic page numbering ────────────────────────
  $: hasMaturity = (snap.maturity?.length ?? 0) > 0;
  $: hasThermal = (snap.thermal?.results?.length ?? 0) > 0;
  $: hasStress = (snap.stress?.hourlyResults?.length ?? 0) > 0;
  $: hasWindCloud = !!(snap.chartImages.wind || snap.chartImages.cloud);
  $: isForecastReport = snap.weatherSource === 'forecast';
  $: isManualReport = snap.weatherSource === 'manual';
  /** The humidity / evaporation page prints whenever there is a weather series. */
  $: hasMoisturePage = (snap.weatherHourly?.length ?? 0) > 0;
  $: evapUnit = us ? 'lb/ft²/h' : 'kg/m²/h';
  const evapDisplay = (kg: number) => (us ? kg * KG_M2_H_TO_LB_FT2_H : kg);
  $: evapDp = us ? 3 : 2;

  // ── Version provenance ───────────────────────────────────────────────────
  // The report cites only the calculations it actually ran: a project that
  // never ran the stress analysis must not appear to claim a stress-model
  // version. See $lib/version.ts.
  $: usedModules = ([] as CalcModuleId[])
    .concat(hasMaturity ? ['maturity'] : [])
    .concat(hasThermal ? ['thermal'] : [])
    .concat(hasStress ? ['stress'] : [])
    .map((id) => CALC_MODULES[id]);

  /** Printed at the foot of every page, so no page can be quoted unversioned. */
  const FOOTER_STAMP = `PCAST v${APP_VERSION} · calc v${CALC_VERSION} · build ${BUILD_ID}`;

  // ── Hourly weather appendix ──────────────────────────────────────────────
  // The full driving series, printed at the back so the analysis pages stay
  // readable. Chunked because 72 rows do not fit on a letter page.
  const WEATHER_ROWS_PER_PAGE = 26;
  $: weatherPages = (() => {
    const rows = snap.weatherHourly ?? [];
    if (!rows.length) return [[]];
    const out: (typeof rows)[] = [];
    for (let i = 0; i < rows.length; i += WEATHER_ROWS_PER_PAGE) {
      out.push(rows.slice(i, i + WEATHER_ROWS_PER_PAGE));
    }
    return out;
  })();
  /** Wet spans in the printed series; empty on the normals path by construction. */
  $: reportRain = rainPeriods(snap.weatherHourly ?? []);

  // Unit-aware conversions for the raw weather series (stored SI).
  const windDisplay = (mps: number) => (us ? mps * 2.23694 : mps);
  const precipDisplay = (mm: number) => (us ? mm * 0.0393701 : mm);
  $: windUnit = us ? 'mph' : 'm/s';
  $: precipUnit = us ? 'in' : 'mm';

  /** `MM-DD HH:00` for a weather row, from the calendar fields it carries. */
  function weatherStamp(row: { month: number; day: number; hour: number }): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(row.month)}-${pad(row.day)} ${pad(row.hour)}:00`;
  }

  function fmtOrDash(value: number | null | undefined, dp = 1): string {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
    return value.toFixed(dp);
  }

  /** Forecast issuance rendered in the project site's timezone. */
  const formatIssuance = (meta: { updateTime: string | null; timeZone: string }) => {
    if (!meta.updateTime) return 'unknown';
    try {
      return new Date(meta.updateTime).toLocaleString([], {
        timeZone: meta.timeZone,
        dateStyle: 'medium',
        timeStyle: 'short'
      });
    } catch {
      return meta.updateTime;
    }
  };

  // Physical page order (one entry = one printed page). Drives both the
  // running page numbers and the table of contents.
  $: pageOrder = (() => {
    const o: string[] = [
      'cover', 'disclaimer', 'provenance', 'acknowledgements', 'toc', 'projectInfo', 'summary', 'materials',
      'materialsCont', 'slabLayout', 'environment'
    ];
    if (hasWindCloud) o.push('environmentCharts');
    if (hasMoisturePage) o.push('moisture');
    const theory = (base: string, key: NarrativeKey) =>
      narrativePages[key].forEach((_, i) => o.push(narrativePageKey(base, i)));
    if (hasMaturity) {
      theory('maturityTheory', 'maturityTheory');
      o.push('maturityCharts', 'maturityTable');
    }
    if (hasThermal) {
      theory('thermalTheory', 'thermalGradientTheory');
      o.push('thermalResults');
    }
    if (hasStress) {
      theory('stressTheory', 'stressCreepTheory');
      o.push('stressParams', 'stressCharts', 'stressTable');
    }
    o.push('appendicesDivider');
    // One key per printed appendix-A page so the running numbers stay right
    // however many hours the weather series holds.
    weatherPages.forEach((_, i) => o.push(`appendixA${i}`));
    return o;
  })();
  $: pageNum = Object.fromEntries(pageOrder.map((k, i) => [k, i + 1])) as Record<string, number>;

  $: tocSections = (() => {
    const s: { title: string; page: number; indent: boolean }[] = [
      { title: 'Disclaimer and Limitation of Liability', page: pageNum.disclaimer, indent: false },
      { title: 'Version and Calculation Provenance', page: pageNum.provenance, indent: false },
      { title: 'Acknowledgements', page: pageNum.acknowledgements, indent: false },
      { title: 'Project Information', page: pageNum.projectInfo, indent: false },
      { title: 'Construction Summary', page: pageNum.summary, indent: false },
      { title: 'Materials', page: pageNum.materials, indent: false },
      { title: 'Slab Layout', page: pageNum.slabLayout, indent: false },
      { title: 'Environment', page: pageNum.environment, indent: false }
    ];
    if (hasMoisturePage) {
      s.push({
        title: 'Humidity and Plastic-Shrinkage Evaporation Check',
        page: pageNum.moisture,
        indent: true
      });
    }
    if (hasMaturity) s.push({ title: 'Concrete Maturity & Strength', page: pageNum.maturityTheory, indent: false });
    if (hasThermal) s.push({ title: 'Thermal Gradient', page: pageNum.thermalTheory, indent: false });
    if (hasStress) s.push({ title: 'Stress & Creep Analysis', page: pageNum.stressTheory, indent: false });
    s.push({ title: 'Appendices', page: pageNum.appendicesDivider, indent: false });
    s.push({
      title: `Appendix A — Hourly ${isForecastReport ? 'Forecast' : 'Weather'} Data`,
      page: pageNum.appendixA0,
      indent: true
    });
    return s;
  })();

  // ── Offscreen Plotly chart capture ───────────────────────────────────────
  async function ensurePlotly() {
    if (!Plotly) {
      const mod = await import('plotly.js-dist-min');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      Plotly = (mod as any).default ?? mod;
    }
    return Plotly;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async function capture(el: HTMLDivElement | null, traces: any[], layout: any, w: number, h: number): Promise<string> {
    if (!el || !traces.length || !Plotly) return '';
    await Plotly.react(el, traces, { ...layout, width: w, height: h }, { staticPlot: true, responsive: false });
    try {
      return await Plotly.toImage(el, { format: 'png', width: w, height: h });
    } catch {
      return '';
    }
  }

  const chartFont = { family: 'Calibri, Carlito, sans-serif', size: 14 };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const baseLayout: any = {
    paper_bgcolor: 'white',
    plot_bgcolor: 'white',
    font: chartFont,
    margin: { t: 50, r: 24, b: 56, l: 78 }
  };

  // ── Chart-parity helpers ─────────────────────────────────────────────────
  // These mirror the on-screen charts in StressAnalysisTab. The printed figure
  // has to be the same figure: same hidden reference traces, same rain bands,
  // same event markers. Anything less makes the report disagree with the screen
  // it was generated from.

  /** Peak-to-trough spread of a series, ignoring gaps. 0 if nothing is finite. */
  function span(values: (number | null | undefined)[]): number {
    let min = Infinity;
    let max = -Infinity;
    for (const v of values) {
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    return max >= min ? max - min : 0;
  }

  /**
   * Same threshold the Stress tab uses: past this the unrelaxed elastic
   * reference sets the y-axis and flattens the curves the chart is about, so it
   * is dropped from the printed figure instead.
   */
  const ELASTIC_SWAMP_FACTOR = 3;
  function swampsAxis(reference: number[], primary: (number | null | undefined)[]): boolean {
    const primarySpan = span(primary);
    if (primarySpan <= 0) return false;
    return span([...primary, ...reference]) > ELASTIC_SWAMP_FACTOR * primarySpan;
  }

  // Whether each elastic reference was dropped — drives the captions that
  // explain its absence, exactly as on the Stress tab.
  let elasticStressHidden = false;
  let elasticKIHidden = false;

  /**
   * First crack anywhere in the window: the natural crack when the slab breaks
   * while continuous, otherwise the first hour the relieved slab still reaches
   * its strength. Matches `firstCrackHour` on the Stress tab.
   */
  $: firstCrackHour = (() => {
    const c = snap.stress?.cracking;
    if (!c) return undefined;
    return c.naturalCrackHour ?? c.exceedanceHoursAfterRelief?.[0];
  })();
  $: firstCrackAfterRelief =
    firstCrackHour !== undefined && snap.stress?.cracking?.naturalCrackHour === undefined;

  const RAIN_FILL = 'rgba(2,132,199,0.07)';
  const RAIN_HATCH = 'rgba(2,132,199,0.5)';

  /**
   * Hatched wet-hour bands, pinned to a hidden 0–1 overlay axis so they span the
   * full plot height however the stress axis scales. Traces rather than layout
   * shapes because only traces carry `fillpattern`.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function rainTraces(spans: RainPeriod[]): any[] {
    return spans.map((p, i) => ({
      x: [p.startHour - 0.5, p.startHour - 0.5, p.endHour + 0.5, p.endHour + 0.5, p.startHour - 0.5],
      y: [0, 1, 1, 0, 0],
      yaxis: 'y2',
      mode: 'none',
      fill: 'toself',
      fillcolor: RAIN_FILL,
      fillpattern: { shape: '/', size: 9, solidity: 0.22, fgcolor: RAIN_HATCH },
      hoverinfo: 'skip',
      name: 'Rain forecast — results unreliable',
      legendgroup: 'rain',
      showlegend: i === 0
    }));
  }

  /** The hidden overlay axis those bands are drawn against. */
  const rainAxis = {
    overlaying: 'y',
    range: [0, 1],
    fixedrange: true,
    visible: false,
    showgrid: false,
    zeroline: false
  };

  /** Saw-cut, first-crack and latest-safe-cut markers, as the Stress tab draws them. */
  function eventShapes(
    cutHour: number | undefined,
    crackHour: number | undefined,
    afterRelief: boolean,
    latestSafeHour: number | undefined
  ) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const shapes: any[] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const annotations: any[] = [];
    const mark = (hour: number, color: string, text: string, y: number) => {
      shapes.push({
        type: 'line', x0: hour, x1: hour, yref: 'paper', y0: 0, y1: 1,
        line: { color, width: 2, dash: 'dash' }
      });
      annotations.push({
        x: hour, y, yref: 'paper', text, showarrow: false,
        font: { size: 12, color }, bgcolor: 'rgba(255,255,255,0.8)', xanchor: 'left'
      });
    };
    if (typeof cutHour === 'number') mark(cutHour, '#2563eb', `saw-cut (+${cutHour} h)`, 1.03);
    if (typeof crackHour === 'number') {
      mark(
        crackHour,
        '#b91c1c',
        afterRelief
          ? `first crack (+${crackHour} h, after joint)`
          : `first crack (+${crackHour} h)`,
        0.93
      );
    }
    if (typeof latestSafeHour === 'number')
      mark(latestSafeHour, '#d97706', `latest safe cut (+${latestSafeHour} h)`, 0.83);
    return { shapes, annotations };
  }

  async function generateCharts() {
    if (!browser) return;
    await ensurePlotly();
    const next = { doh: '', heat: '', strength: '', thermal: '', stressDev: '', stressFibre: '', stressKI: '' };

    // Read units straight off the frozen snapshot — the reactive `us`/label
    // vars are updated by Svelte's scheduler and may be stale during this
    // synchronous call (which runs immediately after `snap` is reassigned).
    const us = snap.unitSystem === 'us';
    const stressUnit = us ? 'psi' : 'MPa';
    const kiUnit = us ? 'psi·in½' : 'MPa·m½';
    const tUnit = us ? '°F' : '°C';
    const strengthUnit = us ? 'psi' : 'MPa';
    const toStress = (psi: number) => (us ? psi : psi * PSI_TO_MPA);
    const toKI = (v: number) => (us ? v : v * KI_US_TO_SI);
    const tempDisplay = (c: number) => (us ? c * 1.8 + 32 : c);

    // ── Maturity charts ───────────────────────────────────────────────────
    const mat = snap.maturity ?? [];
    if (mat.length) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const dohTraces: any[] = [{
        x: mat.map((r) => r.hour),
        y: mat.map((r) => r.degreeOfHydration),
        type: 'scatter', mode: 'lines', name: 'Concrete Maturity',
        line: { color: '#2563eb', width: 2.5 }
      }];
      if (snap.bentz?.length) {
        dohTraces.push({
          x: snap.bentz.map((r) => r.t),
          y: snap.bentz.map((r) => r.alpha),
          type: 'scatter', mode: 'lines', name: 'Bentz (2006)',
          line: { color: '#d97706', width: 2.5 }
        });
      }
      next.doh = await capture(offDoh, dohTraces, {
        ...baseLayout,
        title: { text: 'Degree of Hydration vs Time', font: { size: 16 } },
        xaxis: { title: { text: 'Hours after placement' } },
        yaxis: { title: { text: 'Degree of Hydration (α)' }, range: [0, 1] },
        legend: { orientation: 'h', y: -0.2 }
      }, 1000, 360);

      next.heat = await capture(offHeat, [{
        x: mat.map((r) => r.hour),
        y: mat.map((r) => r.heatOfHydration),
        type: 'scatter', mode: 'lines', name: 'q',
        line: { color: '#dc2626', width: 2.5 }
      }], {
        ...baseLayout,
        title: { text: 'Heat of Hydration Rate vs Time', font: { size: 16 } },
        xaxis: { title: { text: 'Hours after placement' } },
        yaxis: { title: { text: 'Heat Rate (J/g/hr)' } }
      }, 1000, 360);

      // Mirrors the Materials-tab plot: the compressive series appears on a
      // secondary axis whenever an f'c input produced one.
      const hasCompressive = mat.some((r) => r.compressiveStrength !== undefined);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const strengthTraces: any[] = [{
        x: mat.map((r) => r.hour),
        y: mat.map((r) => toStress(r.strength)),
        type: 'scatter', mode: 'lines', name: `Tensile strength (${strengthUnit})`,
        line: { color: '#16a34a', width: 2.5 }
      }];
      if (hasCompressive) {
        strengthTraces.push({
          x: mat.map((r) => r.hour),
          y: mat.map((r) => (r.compressiveStrength === undefined ? null : toStress(r.compressiveStrength))),
          type: 'scatter', mode: 'lines', name: `Compressive strength (${strengthUnit})`,
          line: { color: '#6b7280', dash: 'dot', width: 1.5 }, yaxis: 'y2'
        });
      }
      // Same axis treatment as the Hydration tab (TAC #80): each axis coloured
      // like its line, both from zero, thousands separators.
      const tickformat = us ? ',.0f' : ',.1f';
      next.strength = await capture(offStrength, strengthTraces, {
        ...baseLayout,
        title: { text: 'Tensile Strength vs Time', font: { size: 16 } },
        xaxis: { title: { text: 'Hours after placement' } },
        yaxis: {
          title: { text: `Tensile strength (${strengthUnit})`, font: { color: '#16a34a' } },
          tickfont: { color: '#16a34a' },
          tickformat,
          rangemode: 'tozero'
        },
        showlegend: true,
        legend: { orientation: 'h', y: -0.2 },
        ...(hasCompressive
          ? {
              margin: { t: 50, r: 90, b: 56, l: 78 },
              yaxis2: {
                title: { text: `Compressive strength (${strengthUnit})`, font: { color: '#6b7280' } },
                tickfont: { color: '#6b7280' },
                tickformat,
                rangemode: 'tozero',
                overlaying: 'y',
                side: 'right',
                showgrid: false
              }
            }
          : {})
      }, 1000, 360);
    }

    // ── Thermal gradient profile ──────────────────────────────────────────
    const res = snap.thermal?.results ?? [];
    if (res.length && typeof snap.slabLayout.thickness === 'number') {
      const thicknessM = (snap.slabLayout.thickness as number) * 0.0254;
      const numPoints = res[0]?.temps.length ?? 11;
      const depthsM = Array.from({ length: numPoints }, (_, i) => (thicknessM / (numPoints - 1)) * i);
      const depthsDisplay = us ? depthsM.map((d) => d * 39.3701) : depthsM.map((d) => d * 1000);
      // The hours the Results tab is plotting, not a fixed set — read off the
      // snapshot so the printed figure matches the screen it came from.
      const hours = [...(snap.thermalHours ?? [])]
        .filter((h) => h >= 0 && h < res.length)
        .sort((a, b) => a - b);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const traces: any[] = hours.map((h, i) => ({
        x: res[h].temps.map((t) => tempDisplay(t)),
        y: depthsDisplay,
        type: 'scatter', mode: 'lines', name: `${h} h`,
        line: { color: hourColor(h), dash: hourDash(i), width: 2 }
      }));
      const allTemps = traces.flatMap((t) => t.x as number[]);
      const { annotations, extraTopMargin } = hourLabelAnnotations(
        hours.map((h, i) => ({ hour: h, surfaceTemp: traces[i].x[0], surfaceDepth: depthsDisplay[0] })),
        allTemps.length ? Math.max(...allTemps) - Math.min(...allTemps) : 0
      );
      next.thermal = await capture(offThermal, traces, {
        ...baseLayout,
        title: { text: 'Slab Temperature Gradient Over Time', font: { size: 16 } },
        xaxis: { title: { text: `Temperature (${tUnit})` } },
        yaxis: { title: { text: us ? 'Depth (in)' : 'Depth (mm)' }, autorange: 'reversed' },
        legend: { title: { text: 'Hours after placement' } },
        annotations,
        margin: { ...(baseLayout.margin ?? {}), t: 50 + extraTopMargin }
      }, 1000, 480 + extraTopMargin);
    }

    // ── Stress charts ─────────────────────────────────────────────────────
    if (snap.stress?.hourlyResults?.length) {
      const elastic = snap.stress.hourlyResults;
      const creep = snap.stress.creepResults;
      const hours = elastic.map((r) => r.hour); // hours after placement
      const sMap = new Map<number, number>();
      for (const r of snap.maturity ?? []) sMap.set(r.hour, r.strength);

      // Wet-hour bands and the overlay axis that holds them. Read off the
      // snapshot rather than the reactive `reportRain`, which Svelte's scheduler
      // has not yet updated when this runs.
      const spans = rainPeriods(snap.weatherHourly ?? []);
      const bands = rainTraces(spans);
      const rainLayout = spans.length ? { yaxis2: rainAxis } : {};

      // Regime-switch markers: the planned saw-cut and the first crack —
      // natural where the slab broke while continuous, otherwise the first hour
      // the relieved slab still reached its strength.
      const cutHour = snap.stress.cracking?.sawCutHour;
      const crackHour =
        snap.stress.cracking?.naturalCrackHour ??
        snap.stress.cracking?.exceedanceHoursAfterRelief?.[0];
      const afterRelief = snap.stress.cracking?.naturalCrackHour === undefined;
      const latestSafe =
        snap.sawCutWindow?.status === 'window' ? snap.sawCutWindow.latestSafeHour : undefined;
      const events = eventShapes(cutHour, crackHour, afterRelief, latestSafe);

      const elasticTotals = elastic.map((r) => toStress(r.totalStress));
      const creepTotals = creep.map((r) => toStress(r.creepTotalStress));
      const creepPeaks = creep.map((r) => toStress(r.creepMaxTensile));
      const strengthVals = hours.map((h) => sMap.get(h));
      const hasStrength = strengthVals.some((v) => typeof v === 'number' && v > 0);
      const strengthDisplay = strengthVals.map((v) => (typeof v === 'number' ? toStress(v) : null));

      // The unrelaxed elastic total is dropped, not merely de-emphasized: a
      // static image has no legend to click, so leaving it in would flatten the
      // creep curves the cracking check turns on with no way to recover them.
      elasticStressHidden = swampsAxis(elasticTotals, [
        ...creepTotals,
        ...creepPeaks,
        ...(hasStrength ? strengthDisplay : [])
      ]);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const devTraces: any[] = [
        ...bands,
        { x: hours, y: elasticTotals, name: 'Elastic total', mode: 'lines', visible: elasticStressHidden ? 'legendonly' : true, line: { color: '#9ca3af', dash: 'dot', width: 1.5 } },
        { x: hours, y: creepTotals, name: 'Creep total', mode: 'lines', line: { color: '#2563eb', width: 2.5 } },
        { x: hours, y: creepPeaks, name: 'Creep stress, governing face', mode: 'lines', line: { color: '#dc2626', width: 2.5 } }
      ];
      if (hasStrength) {
        devTraces.push({
          x: hours,
          y: strengthDisplay,
          name: 'Tensile strength (maturity)', mode: 'lines', line: { color: '#16a34a', dash: 'dash', width: 2.5 }
        });
      }

      next.stressDev = await capture(offStressDev, devTraces, {
        ...baseLayout,
        title: { text: 'Stress Development & Cracking Risk', font: { size: 16 } },
        xaxis: { title: { text: 'Hours after placement' } },
        yaxis: { title: { text: `Stress (${stressUnit}, tension +)` }, zeroline: true },
        legend: { orientation: 'h', y: -0.2 },
        ...rainLayout,
        shapes: events.shapes,
        annotations: events.annotations
      }, 1000, 400);

      next.stressFibre = await capture(offStressFibre, [
        ...bands,
        { x: hours, y: creep.map((r) => toStress(r.creepStressTop)), name: 'Top fiber', mode: 'lines', line: { color: '#ea580c', width: 2.5 } },
        { x: hours, y: creep.map((r) => toStress(r.creepStressBottom)), name: 'Bottom fiber', mode: 'lines', line: { color: '#0891b2', width: 2.5 } }
      ], {
        ...baseLayout,
        title: { text: 'Creep-Adjusted Extreme-Fiber Stress', font: { size: 16 } },
        xaxis: { title: { text: 'Hours after placement' } },
        yaxis: { title: { text: `Stress (${stressUnit}, tension +)` }, zeroline: true },
        legend: { orientation: 'h', y: -0.2 },
        ...rainLayout,
        shapes: events.shapes,
        annotations: events.annotations
      }, 1000, 360);

      const elasticKI = elastic.map((r) => toKI(r.stressIntensityKI));
      const creepKI = creep.map((r) => toKI(r.creepKI));
      elasticKIHidden = swampsAxis(elasticKI, creepKI);

      next.stressKI = await capture(offStressKI, [
        ...bands,
        { x: hours, y: elasticKI, name: 'Elastic Kᵢ', mode: 'lines', visible: elasticKIHidden ? 'legendonly' : true, line: { color: '#9ca3af', dash: 'dot', width: 1.5 } },
        { x: hours, y: creepKI, name: 'Creep Kᵢ', mode: 'lines', line: { color: '#7c3aed', width: 2.5 } }
      ], {
        ...baseLayout,
        title: { text: 'Mode-I Stress Intensity Factor', font: { size: 16 } },
        xaxis: { title: { text: 'Hours after placement' } },
        yaxis: { title: { text: `Kᵢ (${kiUnit})` }, zeroline: true },
        legend: { orientation: 'h', y: -0.2 },
        ...rainLayout,
        shapes: events.shapes,
        annotations: events.annotations
      }, 1000, 360);
    } else {
      elasticStressHidden = false;
      elasticKIHidden = false;
    }

    analysisCharts = next;
  }

  async function downloadPdf() {
    if (isGenerating) return;
    isGenerating = true;

    try {
      const html2pdf = (await import('html2pdf.js')).default;

      // Temporarily adjust styles for PDF generation
      paperPreview.style.zoom = '1';
      const pages = paperPreview.querySelectorAll<HTMLElement>('.page');
      pages.forEach((page) => {
        page.style.marginBottom = '0';
        page.style.boxShadow = 'none';
        page.style.borderRadius = '0';
      });

      // Wait for all images (including map) to be fully loaded
      const images = paperPreview.querySelectorAll('img');
      await Promise.all(
        Array.from(images).map((img) => {
          if (img.complete) return Promise.resolve();
          return new Promise((resolve) => {
            img.onload = () => resolve(null);
            img.onerror = () => resolve(null);
          });
        })
      );

      const options = {
        margin: 0,
        // Calculation version in the filename: a folder of archived reports
        // stays sortable and auditable without opening any of them.
        filename: `pavement-cracking-report_calc-v${CALC_VERSION}.pdf`,
        image: { type: 'jpeg' as const, quality: 0.98 },
        html2canvas: {
          scale: 2,
          useCORS: true,
          allowTaint: true,
          letterRendering: true
        },
        jsPDF: {
          unit: 'in',
          format: 'letter',
          orientation: 'portrait' as const
        }
      };

      await html2pdf().set(options).from(paperPreview).save();

      // Restore styles after PDF generation
      paperPreview.style.zoom = '';
      pages.forEach((page) => {
        page.style.marginBottom = '';
        page.style.boxShadow = '';
        page.style.borderRadius = '';
      });
    } catch (error) {
      console.error('Error generating PDF:', error);
      alert('Error generating PDF. Please try again.');
    } finally {
      isGenerating = false;
    }
  }
</script>

<div class="toolbar">
  <button class="update-btn" class:dirty={isDirty} on:click={updatePdf} disabled={isGenerating}>
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="23 4 23 10 17 10"></polyline>
      <polyline points="1 20 1 14 7 14"></polyline>
      <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path>
    </svg>
    Update PDF
  </button>
  <button class="download-btn" on:click={downloadPdf} disabled={isGenerating}>
    {#if isGenerating}
      <svg class="spinner" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M21 12a9 9 0 1 1-6.219-8.56"></path>
      </svg>
      Generating...
    {:else}
      <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
        <polyline points="7 10 12 15 17 10"></polyline>
        <line x1="12" y1="15" x2="12" y2="3"></line>
      </svg>
      Download PDF
    {/if}
  </button>
</div>

<div class="report-container">
  <div class="paper-preview" bind:this={paperPreview}>

    <!-- PAGE 1: Cover Page -->
    <div class="page cover-page">
      <div class="cover-content">
        <div class="cover-title-block">
          <h1 class="cover-title">Pavement Cracking<br/>Analysis Report</h1>
          <div class="cover-divider"></div>
          {#if snap.projectDetails.name}
            <p class="cover-project-name">{snap.projectDetails.name}</p>
          {/if}
          {#if snap.projectDetails.number}
            <p class="cover-meta">Project No. {snap.projectDetails.number}</p>
          {/if}
          <p class="cover-location">
            {snap.selectedLocation ? snap.selectedLocation.label : 'Location not specified'}
          </p>
          {#if snap.projectDetails.client}
            <p class="cover-meta">Client: {snap.projectDetails.client}</p>
          {/if}
          {#if snap.projectDetails.preparedBy}
            <p class="cover-meta">Prepared by: {snap.projectDetails.preparedBy}</p>
          {/if}
          <p class="cover-date">{getFormattedDate(snap.generatedAt)}</p>
          <!-- The methodology behind the numbers inside, stated on the face of
               the report. Full detail on the provenance page. -->
          <p class="cover-version">{CALC_STAMP}</p>
          <p class="cover-build">PCAST v{APP_VERSION} · build {BUILD_ID}</p>
        </div>
        {#if snap.projectDetails.description}
          <div class="cover-description">
            <p class="cover-description-label">Project description</p>
            <p>{snap.projectDetails.description}</p>
          </div>
        {/if}
      </div>
      <div class="cover-footer">
        <p>Generated with PCAST, an open-source federally funded research product. Results depend on the inputs and the environmental data recorded in this report; see the Disclaimer.</p>
      </div>
    </div>

    <!-- Disclaimer & acknowledgements. Text is shared with the About tab
         (see $lib/content/legal.ts) so the two can never drift apart. -->
    <div class="page">
      <div class="page-content">
        <h2 class="page-title">Disclaimer and Limitation of Liability</h2>
        <div class="title-rule"></div>

        {#each DISCLAIMER_PARAGRAPHS as para}
          <p class="legal-para">{para}</p>
        {/each}

        <p class="legal-para">
          This report was generated from the inputs recorded in the preceding sections. Its
          conclusions are conditional on those inputs and on the environmental data identified with
          them; changing either changes the result. Nothing in this report constitutes a
          construction specification, an acceptance criterion, or a substitute for the judgment of
          a licensed engineer of record.
        </p>

        <p class="legal-para">
          The results in this report were produced by PCAST calculation version {CALC_VERSION},
          effective {formatVersionDate(CALC_VERSION_DATE)}. The design calculations are revised
          from time to time; a later version may produce different results from the same inputs.
          The following page records the version of each analysis used, and that record is the
          reference point for any review of this report.
        </p>
      </div>
      <div class="page-number"><span class="page-stamp">{FOOTER_STAMP}</span><p>{pageNum.disclaimer}</p></div>
    </div>

    <!-- Version and calculation provenance. The audit page: what produced the
         numbers in this report, and when that methodology took effect. All
         values read from $lib/version.ts, which is also what the About tab
         shows, so the printed record and the live site cannot disagree. -->
    <div class="page">
      <div class="page-content">
        <h2 class="page-title">Version and Calculation Provenance</h2>
        <div class="title-rule"></div>

        <table class="data-table">
          <tbody>
            <tr><td>Report generated</td><td>{getFormattedDateTime(snap.generatedAt)}</td></tr>
            <tr><td>Calculation version</td><td class="mono">v{CALC_VERSION}</td></tr>
            <tr><td>Calculation version effective</td><td>{formatVersionDate(CALC_VERSION_DATE)}</td></tr>
            <tr><td>Application version</td><td class="mono">v{APP_VERSION}</td></tr>
            <tr><td>Build identifier</td><td class="mono">{BUILD_ID}</td></tr>
          </tbody>
        </table>

        <h3 class="section-subheading">Analyses Used in This Report</h3>
        {#if usedModules.length}
          <table class="data-table">
            <thead>
              <tr><th>Analysis</th><th>Version</th><th>Effective</th><th>Implementation</th></tr>
            </thead>
            <tbody>
              {#each usedModules as m}
                <tr>
                  <td>{m.label}</td>
                  <td class="mono">v{m.version}</td>
                  <td>{formatVersionDate(m.date)}</td>
                  <td class="path">{m.source}</td>
                </tr>
              {/each}
            </tbody>
          </table>
          <p class="tbl-note">
            Only the analyses actually run for this project are listed. Each version covers the
            formulas, coefficients and numerical scheme of that analysis, and changes only when a
            computed result can change.
          </p>
        {:else}
          <p class="legal-para">
            No analyses were run for this report, so no calculation modules are cited.
          </p>
        {/if}

        <h3 class="section-subheading">Calculation Change History</h3>
        <p class="tbl-note">
          Most recent revisions to the design calculations. The complete history is published with
          the source code at github.com/ArmenAmirkhanian/PCAST.
        </p>
        {#each CALC_CHANGELOG.slice(0, 3) as entry}
          <p class="legal-para changelog-entry">
            <strong>v{entry.version} — {formatVersionDate(entry.date)}.</strong>
            {entry.summary}
            {#if entry.modules.length}
              Affected: {entry.modules.map((id) => CALC_MODULES[id].label).join('; ')}.
            {/if}
          </p>
        {/each}
      </div>
      <div class="page-number"><span class="page-stamp">{FOOTER_STAMP}</span><p>{pageNum.provenance}</p></div>
    </div>

    <!-- Acknowledgements -->
    <div class="page">
      <div class="page-content">
        <h2 class="page-title">Acknowledgements</h2>
        <div class="title-rule"></div>

        <h3 class="section-subheading first-subheading">Original Work</h3>
        <p class="legal-para">
          {ORIGINAL_WORK.before}<em>{ORIGINAL_WORK.emphasis}</em>{ORIGINAL_WORK.after}
        </p>
        <p class="legal-para">
          Original contributors: {ORIGINAL_CONTRIBUTORS.join(', ')}.
        </p>

        <h3 class="section-subheading">Web Application Development</h3>
        <p class="legal-para">{WEBAPP_DEVELOPMENT}</p>

        <h3 class="section-subheading">Funding Acknowledgement</h3>
        <p class="legal-para">{FUNDING_ACKNOWLEDGMENT}</p>

        <h3 class="section-subheading">Data Sources</h3>
        {#each DATA_SOURCES as src}
          <p class="legal-para"><strong>{src.label}:</strong> {src.value}</p>
        {/each}
      </div>
      <div class="page-number"><span class="page-stamp">{FOOTER_STAMP}</span><p>{pageNum.acknowledgements}</p></div>
    </div>

    <!-- Table of Contents -->
    <div class="page">
      <div class="page-content">
        <h2 class="page-title">Table of Contents</h2>
        <div class="title-rule"></div>
        <div class="toc-list">
          {#each tocSections as section}
            <div class="toc-entry" class:toc-entry-indent={section.indent}>
              <span class="toc-label">{section.title}</span>
              <span class="toc-dots"> .................................................................................................................................................... </span>
              <span class="toc-page">{section.page}</span>
            </div>
          {/each}
        </div>
      </div>
      <div class="page-number"><span class="page-stamp">{FOOTER_STAMP}</span><p>{pageNum.toc}</p></div>
    </div>

    <!-- Project Information -->
    <div class="page">
      <div class="page-content">
        <h2 class="page-title">Project Information</h2>
        <div class="title-rule"></div>

        <div class="info-grid">
          <div class="info-row">
            <span class="info-label">Project Name:</span>
            <span class="info-value">{formatValue(snap.projectDetails.name)}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Project Number:</span>
            <span class="info-value">{formatValue(snap.projectDetails.number)}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Client / Owner:</span>
            <span class="info-value">{formatValue(snap.projectDetails.client)}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Prepared By:</span>
            <span class="info-value">{formatValue(snap.projectDetails.preparedBy)}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Location:</span>
            <span class="info-value">{snap.selectedLocation?.label ?? 'Not specified'}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Location Method:</span>
            <span class="info-value">{LOCATION_MODE_LABELS[snap.projectInfo.locationMode]}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Latitude:</span>
            <span class="info-value">{formatCoord(snap.selectedLocation?.latitude ?? null)}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Longitude:</span>
            <span class="info-value">{formatCoord(snap.selectedLocation?.longitude ?? null)}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Date:</span>
            <span class="info-value">
              {formatDate(snap.projectInfo.date)}{snap.pastStart ? ' (past date — climate normals)' : ''}
            </span>
          </div>
          <div class="info-row">
            <span class="info-label">Start Hour:</span>
            <span class="info-value">{formatHour(snap.projectInfo.startHour)}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Concrete Temperature at Placement:</span>
            <span class="info-value">{formatTemp(snap.projectInfo.deliveryTempF)}</span>
          </div>
        </div>

        {#if snap.site && snap.site.length === 2}
          <div class="map-section">
            <h3 class="map-title">Project Location Map</h3>
            <div class="map-container">
              <StaticMapView center={snap.site as [number, number]} points={snap.allPoints as [number, number][]} />
            </div>
          </div>
        {/if}
      </div>
      <div class="page-number"><span class="page-stamp">{FOOTER_STAMP}</span><p>{pageNum.projectInfo}</p></div>
    </div>

    <!-- Construction Summary: the one page for field and RE staff. Everything
         on it is repeated, with its basis, in the sections that follow. -->
    <div class="page">
      <div class="page-content">
        <h2 class="page-title">Construction Summary</h2>
        <div class="title-rule"></div>
        <p class="tbl-note">
          Construction-critical results for field and resident-engineer staff. All times are hours
          after the placement start time
          ({formatDate(snap.projectInfo.date)}, {formatHour(snap.projectInfo.startHour)}); the clock
          time is given for reference. The basis for each item is in the sections that follow.
        </p>

        <h3 class="section-subheading first-subheading">Saw-Cut Timing</h3>
        {#if !snap.stress}
          <p class="no-data-message">
            The stress analysis has not been run, so saw-cut timing is not assessed. Run it on the
            Analysis tab and update the report.
          </p>
        {:else}
          {#if sawWindow?.risk}
            <p class="risk-line">
              Saw-cut timing risk:
              <span class="risk-badge risk-{sawWindow.risk}">{RISK_LABEL[sawWindow.risk]}</span>
            </p>
          {/if}
          <div class="info-grid">
            <div class="info-row">
              <span class="info-label">Planned saw-cut:</span>
              <span class="info-value">{formatSawCut(snap.slabLayout.sawCutHoursAfter)}</span>
            </div>
            <div class="info-row">
              <span class="info-label">Latest safe saw-cut:</span>
              <span class="info-value">
                {#if !sawWindow}
                  Not available — re-run the stress analysis
                {:else if sawWindow.status === 'window' && sawWindow.latestSafeHour !== undefined}
                  <strong>{when(sawWindow.latestSafeHour)}</strong>
                {:else if sawWindow.status === 'noCrackInWindow'}
                  Not reached — no natural crack predicted through {when(sawWindow.lastHour)}
                {:else if sawWindow.status === 'noFeasibleWindow'}
                  <strong>None</strong> — the uncut slab is predicted to crack at final set
                {:else}
                  Not available — no tensile-strength history
                {/if}
              </span>
            </div>
            {#if sawWindow?.marginHours !== undefined}
              <div class="info-row">
                <span class="info-label">Margin:</span>
                <span class="info-value">
                  {#if sawWindow.marginHours >= 0}
                    Planned cut is {sawWindow.marginHours} h before the latest safe time
                  {:else}
                    <strong>Planned cut is {-sawWindow.marginHours} h after the latest safe time</strong>
                  {/if}
                </span>
              </div>
            {/if}
            {#if crackCheck}
              <div class="info-row">
                <span class="info-label">Natural-cracking check:</span>
                <span class="info-value">
                  {#if crackCheck.verdict === 'crackedBeforeSawCut'}
                    <strong>Cracks before the planned cut</strong>, at
                    {crackCheck.naturalCrackHour !== undefined ? when(crackCheck.naturalCrackHour) : '—'}
                  {:else if crackCheck.verdict === 'ok'}
                    No crack before the planned cut (peak
                    {fmtFixed((crackCheck.preCutPeakRatio ?? 0) * 100, 0)}% of tensile strength)
                  {:else if crackCheck.verdict === 'noStrengthData'}
                    Not performed — no tensile-strength history
                  {:else}
                    Not applicable — no saw-cut time set
                  {/if}
                </span>
              </div>
            {/if}
            {#if crackCheck?.exceedanceHoursAfterRelief.length}
              <div class="info-row">
                <span class="info-label">After the cut:</span>
                <span class="info-value">
                  Further cracking expected from {when(crackCheck.exceedanceHoursAfterRelief[0])}
                </span>
              </div>
            {/if}
          </div>
          <p class="tbl-note">
            The latest safe saw-cut is one hour before the slab is predicted to crack if it is never
            cut; no other safety margin is applied. The earliest saw-cut time (sawing without
            raveling) is not modeled and should be judged in the field.
            {#if sawWindow}
              Risk rating: High if the cut is planned later than the latest safe time; Moderate if
              less than {sawWindow.lowRiskMinMarginHours} h earlier; Low if
              {sawWindow.lowRiskMinMarginHours} h or more earlier, or if no natural crack is
              predicted in the analysis window. It rates saw-cut timing only.
            {/if}
          </p>
        {/if}

        <h3 class="section-subheading">Weather Watch-Outs</h3>
        <div class="info-grid">
          <div class="info-row">
            <span class="info-label">Plastic-shrinkage evaporation:</span>
            <span class="info-value">
              {#if !snap.evaporation || snap.evaporation.peakRateKg === null}
                Not evaluated
              {:else}
                Peak {evapDisplay(snap.evaporation.peakRateKg).toFixed(evapDp)} {evapUnit}
                {#if snap.evaporation.peakHour !== null}at {when(snap.evaporation.peakHour)}{/if} —
                {#if snap.evaporation.highHours.length}
                  <strong>at or above the ACI 305R limit</strong>; protect the fresh surface
                {:else if snap.evaporation.cautionHours.length}
                  above the low-bleed-mix threshold
                {:else}
                  below the ACI 305R thresholds
                {/if}
              {/if}
            </span>
          </div>
          <div class="info-row">
            <span class="info-label">Rain forecast:</span>
            <span class="info-value">
              {#if reportRain.length}
                <strong>{rainSpanLabel(reportRain)}</strong> — results not reliable from the first
                wet hour
              {:else if isForecastReport}
                None forecast
              {:else}
                Not assessed (climate normals carry no precipitation)
              {/if}
            </span>
          </div>
        </div>

        <h3 class="section-subheading">Mix and Slab</h3>
        <div class="info-grid">
          <div class="info-row">
            <span class="info-label">Concrete temperature at placement:</span>
            <span class="info-value">{formatTemp(snap.projectInfo.deliveryTempF)}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Cement / SCM:</span>
            <span class="info-value">{formatValue(snap.materials.cementType)} / {formatValue(snap.materials.scm)}</span>
          </div>
          <div class="info-row">
            <span class="info-label">w/cm:</span>
            <span class="info-value">{formatWaterCementRatio(snap.materials.waterCementRatio)}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Curing:</span>
            <span class="info-value">{formatCuring(snap.materials.curing)}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Slab thickness / joint spacing:</span>
            <span class="info-value">{formatThickness(snap.slabLayout.thickness)} / {formatJointSpacing(snap.slabLayout.jointSpacing)}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Base type:</span>
            <span class="info-value">{formatValue(snap.slabLayout.baseType)}</span>
          </div>
        </div>
      </div>
      <div class="page-number"><span class="page-stamp">{FOOTER_STAMP}</span><p>{pageNum.summary}</p></div>
    </div>

    <!-- Materials -->
    <div class="page">
      <div class="page-content">
        <h2 class="page-title">Materials</h2>
        <div class="title-rule"></div>

        <div class="info-grid">
          <div class="info-row">
            <span class="info-label">Cement Type:</span>
            <span class="info-value">{formatValue(snap.materials.cementType)}</span>
          </div>
          <div class="info-row">
            <span class="info-label">SCM:</span>
            <span class="info-value">{formatValue(snap.materials.scm)}</span>
          </div>
          <div class="info-row">
            <span class="info-label">
              w/c (m):
              <div style="font-size: 10pt; color: #666; font-weight: normal; margin-top: 2pt;">Allowed range: 0.37 - 0.45</div>
            </span>
            <span class="info-value">{formatWaterCementRatio(snap.materials.waterCementRatio)}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Curing:</span>
            <span class="info-value">{formatCuring(snap.materials.curing)}</span>
          </div>
        </div>

        {#if snap.materials.hydrationModel}
          {@const modelId = snap.materials.hydrationModel as HydrationModel}
          <h3 class="section-subheading">Cement Hydration Model</h3>
          <div class="info-grid">
            <div class="info-row">
              <span class="info-label">Model:</span>
              <span class="info-value">{HYDRATION_MODEL_NAMES[modelId]}</span>
            </div>
          </div>
          <div class="hydration-equation prose prose-sm max-w-none">
            <!-- eslint-disable-next-line svelte/no-at-html-tags -->
            {@html hydrationModelEquations[modelId]}
          </div>
        {:else}
          <h3 class="section-subheading">Cement Hydration Model</h3>
          <div class="info-grid">
            <div class="info-row">
              <span class="info-label">Model:</span>
              <span class="info-value">{CMM_NAME} (default)</span>
            </div>
          </div>
          <p class="narrative-note">
            Exponential hydration model with cement-system-specific coefficients derived from the
            w/cm, cement type and SCM listed above.
            {#if hasMaturity}
              Its equations and results are given in the Concrete Maturity &amp; Strength section
              (page {pageNum.maturityTheory}).
            {:else}
              The model had not been run when this report was generated; run it on the Materials tab
              to include its results.
            {/if}
          </p>
        {/if}
      </div>
      <div class="page-number"><span class="page-stamp">{FOOTER_STAMP}</span><p>{pageNum.materials}</p></div>
    </div>

    <!-- Hydration Model Variables & Results -->
    <div class="page">
      <div class="page-content">
        <h2 class="page-title">Materials (cont'd)</h2>
        <div class="title-rule"></div>

        {#if snap.materials.hydrationModel}
          {@const modelId = snap.materials.hydrationModel as HydrationModel}
          {@const results = snap.hydrationModelResults[modelId]}

          <h3 class="section-subheading">Input Variables — {HYDRATION_MODEL_NAMES[modelId]}</h3>

          <table class="hydration-table">
            <thead>
              <tr>
                <th>Symbol</th>
                <th>Description</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              {#if WC_NOTE_MODELS.includes(modelId)}
                <tr>
                  <td class="mono">w/c</td>
                  <td>Water-cement ratio</td>
                  <td class="mono">{formatWaterCementRatio(snap.materials.waterCementRatio)}</td>
                </tr>
              {/if}
              {#each MODEL_VARIABLES[modelId].filter(v => !v.isConstant) as v (v.key)}
                <tr>
                  <td class="mono">{v.symbol}</td>
                  <td>{v.definition}{v.unit ? ` (${v.unit})` : ''}</td>
                  <td class="mono">{fmtInput(modelId, v.key)}</td>
                </tr>
              {/each}
              {#each MODEL_VARIABLES[modelId].filter(v => v.isConstant) as v (v.key)}
                <tr class="constant-row">
                  <td class="mono">{v.symbol}</td>
                  <td>{v.definition}{v.unit ? ` (${v.unit})` : ''} <em>(constant)</em></td>
                  <td class="mono">{v.constantValue}</td>
                </tr>
              {/each}
            </tbody>
          </table>

          {#if results !== undefined}
            <h3 class="section-subheading" style="margin-top: 14pt;">Results</h3>
            <table class="hydration-table">
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th>Description</th>
                  <th>Value</th>
                </tr>
              </thead>
              <tbody>
                {#each MODEL_RESULT_LABELS[modelId] as r (r.key)}
                  <tr class:result-final={r.key === 'alpha'}>
                    <td class="mono">{r.symbol}</td>
                    <td>{r.definition}{r.unit ? ` (${r.unit})` : ''}</td>
                    <td class="mono">{fmt((results as Record<string, number>)[r.key])}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          {:else}
            <p class="no-data-message">Calculate the model in the Materials tab to show results here.</p>
          {/if}
        {:else}
          <h3 class="section-subheading">Input Variables — {CMM_NAME}</h3>
          <table class="hydration-table">
            <thead>
              <tr>
                <th>Symbol</th>
                <th>Description</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td class="mono">w/cm</td>
                <td>Water-to-cementitious ratio</td>
                <td class="mono">{formatWaterCementRatio(snap.materials.waterCementRatio)}</td>
              </tr>
              <tr>
                <td class="mono">—</td>
                <td>Cement type / SCM</td>
                <td class="mono">{formatValue(snap.materials.cementType)} / {formatValue(snap.materials.scm)}</td>
              </tr>
              <tr>
                <td class="mono">T<sub>c</sub></td>
                <td>Curing temperature (concrete temperature at placement)</td>
                <td class="mono">{formatTemp(snap.projectInfo.deliveryTempF)}</td>
              </tr>
              {#if snap.materials.strengthInputMode === 'fc28'}
                <tr>
                  <td class="mono">f′<sub>c,28</sub></td>
                  <td>28-day compressive strength</td>
                  <td class="mono">{snap.materials.fc28Psi === '' ? 'Not specified (KIC-based strength used)' : fmtStrengthPsi(snap.materials.fc28Psi)}</td>
                </tr>
              {:else}
                <tr>
                  <td class="mono">f′<sub>c</sub>(t)</td>
                  <td>Compressive strength development curve</td>
                  <td class="mono">
                    {#if cmmCurvePoints.length}
                      {cmmCurvePoints.map((p) => `${p.ageDays} d: ${fmtStrengthPsi(p.fcPsi)}`).join('; ')}
                    {:else}
                      Not specified (KIC-based strength used)
                    {/if}
                  </td>
                </tr>
              {/if}
              <tr>
                <td class="mono">C</td>
                <td>Tensile conversion, f<sub>t</sub> = C·√f′<sub>c</sub> (psi basis)</td>
                <td class="mono">{TENSILE_PRESET_LABELS[snap.materials.tensilePreset] ?? snap.materials.tensilePreset} ({snap.materials.tensileCoeff})</td>
              </tr>
            </tbody>
          </table>
          {#if hasMaturity}
            <p class="tbl-note">
              Hourly results (equivalent age, degree of hydration, heat and strength) are given in the
              Concrete Maturity &amp; Strength section (page {pageNum.maturityTheory}).
            </p>
          {:else}
            <p class="no-data-message">Run the Concrete Maturity Model on the Materials tab to show results here.</p>
          {/if}
        {/if}
      </div>
      <div class="page-number"><span class="page-stamp">{FOOTER_STAMP}</span><p>{pageNum.materialsCont}</p></div>
    </div>

    <!-- Slab Layout -->
    <div class="page">
      <div class="page-content">
        <h2 class="page-title">Slab Layout</h2>
        <div class="title-rule"></div>

        <div class="info-grid">
          <div class="info-row">
            <span class="info-label">Slab Thickness:</span>
            <span class="info-value">{formatThickness(snap.slabLayout.thickness)}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Joint Spacing:</span>
            <span class="info-value">{formatJointSpacing(snap.slabLayout.jointSpacing)}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Expected Saw Cutting Time:</span>
            <span class="info-value">{formatSawCut(snap.slabLayout.sawCutHoursAfter)}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Joint Type:</span>
            <span class="info-value">{formatValue(snap.slabLayout.jointType)}</span>
          </div>
          <div class="info-row">
            <span class="info-label">Base Type:</span>
            <span class="info-value">{formatValue(snap.slabLayout.baseType)}</span>
          </div>
        </div>
      </div>
      <div class="page-number"><span class="page-stamp">{FOOTER_STAMP}</span><p>{pageNum.slabLayout}</p></div>
    </div>

    <!-- Environment -->
    <div class="page">
      <div class="page-content">
        <h2 class="page-title">Environment</h2>
        <div class="title-rule"></div>

        <h3 class="section-subheading">
          {isForecastReport
            ? 'Live NOAA/NWS Forecast'
            : isManualReport
              ? 'User-Supplied Weather Data'
              : 'Nearest Weather Stations'}
        </h3>

        {#if snap.selectedLocation}
          <div class="env-info">
            <p>
              <span class="env-label">Selected location:</span>
              <span class="env-value">{snap.selectedLocation.label}</span>
              <span class="env-coords">({formatCoord(snap.selectedLocation.latitude)}, {formatCoord(snap.selectedLocation.longitude)})</span>
            </p>
            <p>
              <span class="env-label">Start date:</span>
              <span class="env-value">{formatDate(snap.projectInfo.date)}</span>
              <span class="env-label">at</span>
              <span class="env-value">{formatHour(snap.projectInfo.startHour)}</span>
            </p>
            <p>
              <span class="env-label">Weather data source:</span>
              <span class="env-value">
                {isForecastReport
                  ? 'NOAA/NWS gridded 72-hour forecast'
                  : isManualReport
                    ? WEATHER_SOURCE_LABELS.manual
                    : 'NOAA hourly climate normals (1991–2020), inverse-distance weighted to the project site'}
              </span>
            </p>
            {#if isManualReport}
              <p class="env-caveat">
                The hourly air temperature, wind speed, cloud cover and relative humidity were
                entered or pasted by the user, and are printed in full in Appendix A. They were not
                obtained or checked by this tool, which takes no responsibility for their source or
                accuracy. Results are only as representative as the data supplied.
              </p>
            {:else if !isForecastReport}
              <p class="env-caveat">
                Each hour of the analysis series is the inverse-distance-weighted mean (power
                {IDW_POWER}) of the stations listed below, using the weights shown. No elevation
                correction is applied.
                {#if snap.pastStart}
                  The start date is in the past: these are typical conditions for the calendar
                  date, not the weather that actually occurred on site.
                {/if}
              </p>
              <p class="env-caveat">
                Climate normals are 30-year averages for each hour of the calendar date, not a
                prediction for the placement. Averaging smooths out the hot, dry, clear and windy
                days that govern early-age cracking risk, so normals can differ markedly from the
                weather on any given day. They tend to understate temperature and overstate humidity
                and cloud cover, especially in arid regions. Treat normals-based results as typical
                rather than worst-case.
              </p>
            {/if}
            {#if isForecastReport && snap.forecastMeta}
              <p>
                <span class="env-label">Forecast grid:</span>
                <span class="env-value"
                  >{snap.forecastMeta.gridId}
                  {snap.forecastMeta.gridX},{snap.forecastMeta.gridY}</span>
                <span class="env-label">issued</span>
                <span class="env-value">{formatIssuance(snap.forecastMeta)}</span>
              </p>
              <p class="env-caveat">
                Forecast-driven results reflect a single predicted realization and are valid only
                for the issuance time shown above; NOAA reissues these grids roughly hourly.
                {#if snap.forecastMeta.estimatedLeadingHours > 0}
                  The first {snap.forecastMeta.estimatedLeadingHours} hour(s) preceded the issued
                  forecast and were held at the earliest available value.
                {/if}
              </p>
            {/if}
          </div>
        {/if}

        {#if snap.weatherStations.length > 0}
          <div class="weather-table-wrapper">
            <table class="weather-table">
              <thead>
                <tr>
                  <th>{isForecastReport ? 'Forecast grid point' : 'Station'}</th>
                  <th>Latitude</th>
                  <th>Longitude</th>
                  <th>Elevation</th>
                  <th>Distance</th>
                  {#if !isForecastReport}<th>IDW Weight</th>{/if}
                </tr>
              </thead>
              <tbody>
                {#each snap.weatherStations as station}
                  <tr>
                    <td>
                      <div class="station-name">{station.name ?? 'Station'}</div>
                      <div class="station-id">
                        {station.ghcnId ??
                          (isForecastReport ? 'NWS gridded forecast at project coordinates' : 'N/A')}
                      </div>
                    </td>
                    <td>{formatCoord(station.latitude)}</td>
                    <td>{formatCoord(station.longitude)}</td>
                    <td>{formatElevation(station.elevation)}</td>
                    <td>{formatDistance(station.distanceKm)}</td>
                    {#if !isForecastReport}
                      <td>{station.weight != null ? `${(station.weight * 100).toFixed(1)}%` : '—'}</td>
                    {/if}
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {:else if isManualReport && snap.weatherHourly.length}
          <!-- No station or grid point behind user-supplied data. -->
        {:else}
          <p class="no-data-message">No weather data available. Run the lookup on the Environment tab to populate this section.</p>
        {/if}

        {#if snap.chartImages.temp}
          <h3 class="section-subheading">72-Hour Charts (Plotly)</h3>
          <div class="charts-container">
            <div class="chart-wrapper">
              <img src={snap.chartImages.temp} alt="Temperature Chart" class="chart-image" />
            </div>
          </div>
        {/if}
      </div>
      <div class="page-number"><span class="page-stamp">{FOOTER_STAMP}</span><p>{pageNum.environment}</p></div>
    </div>

    <!-- Environment - Remaining Charts -->
    {#if hasWindCloud}
      <div class="page">
        <div class="page-content">
          <h2 class="page-title">Environment</h2>
          <div class="title-rule"></div>

          <div class="charts-container">
            {#if snap.chartImages.wind}
              <div class="chart-wrapper">
                <img src={snap.chartImages.wind} alt="Wind Speed Chart" class="chart-image" />
              </div>
            {/if}
            {#if snap.chartImages.cloud}
              <div class="chart-wrapper">
                <img src={snap.chartImages.cloud} alt="Cloud Cover Chart" class="chart-image" />
              </div>
            {/if}
          </div>
        </div>
        <div class="page-number"><span class="page-stamp">{FOOTER_STAMP}</span><p>{pageNum.environmentCharts}</p></div>
      </div>
    {/if}

    <!-- Humidity and the ACI 305R plastic-shrinkage evaporation check (TAC F-50). -->
    {#if hasMoisturePage}
      {@const ev = snap.evaporation}
      <div class="page">
        <div class="page-content">
          <h2 class="page-title">Environment — Humidity and Evaporation</h2>
          <div class="title-rule"></div>

          <p class="tbl-note">
            Relative humidity is shown for information. The thermal, maturity and stress analyses in
            this report do not use humidity: none of them models moisture loss, drying shrinkage
            or plastic shrinkage. Humidity is used only in the separate screening check below.
          </p>

          {#if snap.chartImages.rh}
            <div class="charts-container">
              <div class="chart-wrapper">
                <img src={snap.chartImages.rh} alt="Relative Humidity Chart" class="chart-image" />
              </div>
            </div>
          {/if}

          <h3 class="section-subheading">Plastic-Shrinkage Evaporation Check (ACI 305R)</h3>
          {#if !ev}
            <p class="no-data-message">
              Not evaluated: no concrete temperature at placement was entered in Project Info.
            </p>
          {:else if ev.peakRateKg === null}
            <p class="no-data-message">
              Not evaluated: the weather data has no relative humidity for the first
              {EVAP_WINDOW_HOURS} hours.
            </p>
          {:else}
            <p class="env-caveat">
              <strong>
                Peak rate {evapDisplay(ev.peakRateKg).toFixed(evapDp)} {evapUnit} at
                {ev.peakHour !== null ? when(ev.peakHour) : '—'}.
                {#if ev.highHours.length}
                  At or above the ACI 305R limit of {evapDisplay(EVAP_LIMIT_KG).toFixed(evapDp)}
                  {evapUnit} in {hourSpanLabel(ev.highHours)}: protect the fresh surface or
                  reschedule.
                {:else if ev.cautionHours.length}
                  At or above {evapDisplay(EVAP_CAUTION_KG).toFixed(evapDp)} {evapUnit}, the
                  threshold for low-bleed mixes, in {hourSpanLabel(ev.cautionHours)}.
                {:else}
                  Below {evapDisplay(EVAP_CAUTION_KG).toFixed(evapDp)} {evapUnit} throughout.
                {/if}
              </strong>
            </p>
            <table class="data-table compact">
              <thead>
                <tr>
                  <th>Hours after placement</th>
                  <th class="num">Air temp ({tUnit})</th>
                  <th class="num">RH (%)</th>
                  <th class="num">Wind ({windUnit})</th>
                  <th class="num">Evaporation ({evapUnit})</th>
                </tr>
              </thead>
              <tbody>
                {#each ev.hours as h (h.hour)}
                  <tr class:wet-row={h.level === 'high'}>
                    <td class="mono">{h.hour}</td>
                    <td class="mono num">{fmtOrDash(tempDisplay(h.airTempC), 1)}</td>
                    <td class="mono num">{fmtOrDash(h.rhPct, 0)}</td>
                    <td class="mono num">{fmtOrDash(windDisplay(h.windMps), 1)}</td>
                    <td class="mono num"
                      >{h.rateKg === null ? '—' : evapDisplay(h.rateKg).toFixed(evapDp)}{h.level ===
                      'high'
                        ? ' ▲'
                        : h.level === 'caution'
                          ? ' △'
                          : ''}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
            <p class="tbl-note">
              ▲ at or above {evapDisplay(EVAP_LIMIT_KG).toFixed(evapDp)} {evapUnit} (ACI 305R:
              precautions needed). △ at or above {evapDisplay(EVAP_CAUTION_KG).toFixed(evapDp)}
              {evapUnit} (precautions advisable for low-bleed mixes). Rate from the Uno (1998)
              closed form of the ACI 305R nomograph, for the first {EVAP_WINDOW_HOURS} hours after
              placement.
              <strong>
                The concrete temperature is taken as the concrete temperature at placement entered in Project Info
                ({fmtOrDash(tempDisplay(ev.concreteTempC), 1)} {tUnit}) and held constant for every
                hour.
              </strong>
              The real surface temperature changes with hydration and weather, so this is a
              screening estimate. Wind is the 10 m value from the weather data. The nomograph
              assumes wind about 0.5 m above the surface, so the rate is somewhat overstated.
              {#if ev.missingRhHours.length}
                No humidity for {hourSpanLabel(ev.missingRhHours)}; those hours are not assessed.
              {/if}
            </p>
          {/if}
        </div>
        <div class="page-number"><span class="page-stamp">{FOOTER_STAMP}</span><p>{pageNum.moisture}</p></div>
      </div>
    {/if}

    <!-- ===================== CONCRETE MATURITY ===================== -->
    {#if hasMaturity}
      <!-- Maturity theory -->
      {#each narrativePages.maturityTheory as html, i}
      <div class="page">
        <div class="page-content">
          <h2 class="page-title">Concrete Maturity &amp; Early Strength{i > 0 ? " (cont'd)" : ''}</h2>
          <div class="title-rule"></div>
          <p class="module-stamp">
            Calculation module v{CALC_MODULES.maturity.version}, effective
            {formatVersionDate(CALC_MODULES.maturity.date)}
          </p>
          <div class="narrative">
            <!-- eslint-disable-next-line svelte/no-at-html-tags -->
            {@html html}
          </div>
        </div>
        <div class="page-number"><span class="page-stamp">{FOOTER_STAMP}</span><p>{pageNum[narrativePageKey('maturityTheory', i)]}</p></div>
      </div>
      {/each}

      <!-- Maturity charts -->
      <div class="page">
        <div class="page-content">
          <h2 class="page-title">Concrete Maturity — Plots</h2>
          <div class="title-rule"></div>
          {#if analysisCharts.doh}
            <div class="chart-block">
              <img src={analysisCharts.doh} alt="Degree of Hydration vs Time" class="chart-image" />
            </div>
          {/if}
          {#if analysisCharts.heat}
            <div class="chart-block">
              <img src={analysisCharts.heat} alt="Heat of Hydration Rate vs Time" class="chart-image" />
            </div>
          {/if}
          {#if analysisCharts.strength}
            <div class="chart-block">
              <img src={analysisCharts.strength} alt="Tensile Strength vs Time" class="chart-image" />
            </div>
          {/if}
        </div>
        <div class="page-number"><span class="page-stamp">{FOOTER_STAMP}</span><p>{pageNum.maturityCharts}</p></div>
      </div>

      <!-- Maturity table -->
      <div class="page">
        <div class="page-content">
          <h2 class="page-title">Concrete Maturity — Hourly Results</h2>
          <div class="title-rule"></div>
          <p class="tbl-note">Values sampled at 6-hour intervals over the 72-hour analysis. Equivalent age is the Arrhenius-adjusted maturity at the reference temperature.</p>
          <table class="data-table">
            <thead>
              <tr>
                <th>Hours after placement</th>
                <th class="num">Equiv. Age (hr)</th>
                <th class="num">Hydration (α)</th>
                <th class="num">Heat Rate (J/g/hr)</th>
                <th class="num">Tensile strength ({strengthUnit})</th>
              </tr>
            </thead>
            <tbody>
              {#each sampleEvery(snap.maturity, 6) as row (row.hour)}
                <tr>
                  <td class="mono">{row.hour}</td>
                  <td class="mono num">{fmt(row.equivalentAge)}</td>
                  <td class="mono num">{fmt(row.degreeOfHydration)}</td>
                  <td class="mono num">{fmt(row.heatOfHydration)}</td>
                  <td class="mono num">{fmtFixed(toStress(row.strength), us ? 0 : 2)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
        <div class="page-number"><span class="page-stamp">{FOOTER_STAMP}</span><p>{pageNum.maturityTable}</p></div>
      </div>
    {/if}

    <!-- ===================== THERMAL GRADIENT ===================== -->
    {#if hasThermal}
      <!-- Thermal theory -->
      {#each narrativePages.thermalGradientTheory as html, i}
      <div class="page">
        <div class="page-content">
          <h2 class="page-title">Thermal Gradient Analysis{i > 0 ? " (cont'd)" : ''}</h2>
          <div class="title-rule"></div>
          <p class="module-stamp">
            Calculation module v{CALC_MODULES.thermal.version}, effective
            {formatVersionDate(CALC_MODULES.thermal.date)}
          </p>
          <div class="narrative">
            <!-- eslint-disable-next-line svelte/no-at-html-tags -->
            {@html html}
          </div>
        </div>
        <div class="page-number"><span class="page-stamp">{FOOTER_STAMP}</span><p>{pageNum[narrativePageKey('thermalTheory', i)]}</p></div>
      </div>
      {/each}

      <!-- Thermal chart + table -->
      <div class="page">
        <div class="page-content">
          <h2 class="page-title">Thermal Gradient — Results</h2>
          <div class="title-rule"></div>
          {#if analysisCharts.thermal}
            <div class="chart-block">
              <img src={analysisCharts.thermal} alt="Slab Temperature Gradient Over Time" class="chart-image" />
              <p class="chart-caption">
                Depth profiles at the {thermalHours().length} hour(s) selected on the Results tab.
                The y-axis runs from slab surface (top) to slab bottom.
              </p>
            </div>
          {/if}
          <h3 class="section-subheading">Profile Summary</h3>
          <p class="tbl-note">
            Temperature at the slab surface, mid-depth, and bottom, with the top-minus-bottom
            gradient that loads the stress analysis.
            {#if thermalTableHours().length < thermalHours().length}
              Thinned to {thermalTableHours().length} of the {thermalHours().length} plotted hours
              so the table fits one page.
            {/if}
          </p>
          <table class="data-table">
            <thead>
              <tr>
                <th>Hours after placement</th>
                <th class="num">Surface ({tUnit})</th>
                <th class="num">Mid-depth ({tUnit})</th>
                <th class="num">Bottom ({tUnit})</th>
                <th class="num">Gradient ({tUnit})</th>
              </tr>
            </thead>
            <tbody>
              {#each thermalSummaryRows() as row (row.hour)}
                <tr>
                  <td class="mono">{row.hour}</td>
                  <td class="mono num">{fmtFixed(row.surface, 1)}</td>
                  <td class="mono num">{fmtFixed(row.mid, 1)}</td>
                  <td class="mono num">{fmtFixed(row.bottom, 1)}</td>
                  <td class="mono num">{fmtFixed(row.gradient, 1)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
        <div class="page-number"><span class="page-stamp">{FOOTER_STAMP}</span><p>{pageNum.thermalResults}</p></div>
      </div>
    {/if}

    <!-- ===================== STRESS & CREEP ===================== -->
    {#if hasStress}
      <!-- Stress theory -->
      {#each narrativePages.stressCreepTheory as html, i}
      <div class="page">
        <div class="page-content">
          <h2 class="page-title">Early-Age Stress &amp; Creep Analysis{i > 0 ? " (cont'd)" : ''}</h2>
          <div class="title-rule"></div>
          <p class="module-stamp">
            Calculation module v{CALC_MODULES.stress.version}, effective
            {formatVersionDate(CALC_MODULES.stress.date)}
          </p>
          <div class="narrative">
            <!-- eslint-disable-next-line svelte/no-at-html-tags -->
            {@html html}
          </div>
        </div>
        <div class="page-number"><span class="page-stamp">{FOOTER_STAMP}</span><p>{pageNum[narrativePageKey('stressTheory', i)]}</p></div>
      </div>
      {/each}

      <!-- Stress parameters + first chart -->
      <div class="page">
        <div class="page-content">
          <h2 class="page-title">Stress Analysis — Parameters</h2>
          <div class="title-rule"></div>
          <p class="tbl-note">Analysis inputs in US engineering units. Slab geometry is taken from the Slab Layout tab; modulus develops from the maturity result toward the mature value below.</p>
          <table class="data-table">
            <thead>
              <tr><th>Parameter</th><th>Symbol</th><th class="num">Value</th></tr>
            </thead>
            <tbody>
              <tr><td>Slab thickness</td><td class="mono">h</td><td class="mono num">{fmtFixed((snap.slabLayout.thickness as number) || 0, 2)} in</td></tr>
              <tr><td>Joint spacing</td><td class="mono">L</td><td class="mono num">{fmtFixed((snap.slabLayout.jointSpacing as number) || 0, 1)} ft</td></tr>
              <tr><td>Analysis start (final set time)</td><td class="mono">n₀</td><td class="mono num">{stressStartHour ?? '—'} hr</td></tr>
              <tr><td>Mature elastic modulus</td><td class="mono">E</td><td class="mono num">{fmtFixed(snap.stressParams.matureModulusPsi, 0)} psi</td></tr>
              <tr><td>Ultimate degree of hydration</td><td class="mono">α<sub>u</sub></td><td class="mono num">{fmt(alphaUltimate)}</td></tr>
              <tr><td>Poisson's ratio</td><td class="mono">ν</td><td class="mono num">{fmt(snap.stressParams.poissonRatio)}</td></tr>
              <tr><td>Coefficient of thermal expansion</td><td class="mono">α</td><td class="mono num">{snap.stressParams.coteF.toExponential(2)} /°F</td></tr>
              {#if snap.stressParams.subgradeInput === 'cbr'}
                <tr><td>Subgrade CBR (soaked)</td><td class="mono">CBR</td><td class="mono num">{fmt(snap.stressParams.subgradeCbr)} %</td></tr>
                <tr><td>Subgrade resilient modulus (AASHTO 1993: 1500 × CBR)</td><td class="mono">M<sub>R</sub></td><td class="mono num">{fmtFixed(mrFromCbr(snap.stressParams.subgradeCbr), 0)} psi</td></tr>
              {:else if snap.stressParams.subgradeInput === 'mr'}
                <tr><td>Subgrade resilient modulus</td><td class="mono">M<sub>R</sub></td><td class="mono num">{fmtFixed(snap.stressParams.subgradeMrPsi, 0)} psi</td></tr>
              {/if}
              <tr><td>Modulus of subgrade reaction{snap.stressParams.subgradeInput === 'k' ? '' : ' (AASHTO 1993: M_R ÷ 19.4, static)'}</td><td class="mono">k</td><td class="mono num">{fmtFixed(effectiveKValue(snap.stressParams), 0)} psi/in</td></tr>
              <tr><td>Slab–base friction coefficient</td><td class="mono">μ</td><td class="mono num">{fmt(snap.stressParams.frictionCoefficient)}</td></tr>
              <tr><td>Normalized saw-cut depth</td><td class="mono">a/h</td><td class="mono num">{snap.stressParams.sawcutNormalized === '' ? 'Free joint' : fmt(snap.stressParams.sawcutNormalized as number)}</td></tr>
              <tr><td>Creep coefficient</td><td class="mono">a₁</td><td class="mono num">{fmt(snap.stressParams.creepA1)}</td></tr>
            </tbody>
          </table>
          <!-- Stated before the numbers, as on the Stress tab: the thermal model
               has no rainfall term, so nothing below it survives a wet slab. -->
          {#if reportRain.length}
            <p class="callout callout-warn">
              <strong>Rain is forecast from {when(reportRain[0].startHour)} — results are not
              reliable from that hour onward.</strong>
              The thermal model has no rainfall term: it cannot reproduce evaporative cooling from a
              wetted surface, the latent-heat sink of standing water, or the loss of incoming solar
              radiation under a rain shaft. Because the model integrates forward, the error persists
              through the remaining hours, not only the wet ones.
              {rainHourCount(reportRain)} of the 72 hours are wet, in {reportRain.length} period(s):
              {rainSpanLabel(reportRain)}. These are hatched on the charts. Treat the saw-cut
              verdict as indicative only.
            </p>
          {/if}
          {#if peakTensile}
            <p class="callout">
              Peak creep-adjusted tensile demand: <strong>{fmtFixed(toStress(peakTensile.value), 1)} {stressUnit}</strong> at <strong>{when(peakTensile.hour)}</strong>.
            </p>
          {/if}
          {#if crackCheck}
            {#if crackCheck.verdict === 'crackedBeforeSawCut'}
              <p class="callout">
                <strong>Saw-cut timing inadequate.</strong> The creep-adjusted tensile demand reaches the tensile strength
                ({fmtFixed(toStress(crackCheck.crackDemand ?? 0), 1)} vs {fmtFixed(toStress(crackCheck.crackStrength ?? 0), 1)} {stressUnit})
                at <strong>{crackCheck.naturalCrackHour !== undefined ? when(crackCheck.naturalCrackHour) : '—'}</strong>{#if crackCheck.sawCutHour !== undefined}, {crackCheck.sawCutHour - (crackCheck.naturalCrackHour ?? 0)} hour(s) before the planned saw-cut at {when(crackCheck.sawCutHour)}{/if}.
                An uncontrolled transverse crack is predicted at that hour; from there the slab is analyzed as a cracked, finite panel rather than a continuous infinite slab.
              </p>
            {:else if crackCheck.verdict === 'ok'}
              <p class="callout">
                <strong>Saw-cut timing adequate.</strong> No natural cracking is predicted before the saw-cut at {crackCheck.sawCutHour !== undefined ? when(crackCheck.sawCutHour) : '—'}; the slab reaches at most
                {fmtFixed((crackCheck.preCutPeakRatio ?? 0) * 100, 0)}% of its tensile strength while continuous (at {crackCheck.preCutPeakRatioHour !== undefined ? when(crackCheck.preCutPeakRatioHour) : '—'}).
              </p>
            {:else if crackCheck.verdict === 'noStrengthData'}
              <p class="callout">
                <strong>Cracking check not performed.</strong> No tensile-strength history was available, so the slab was carried as a continuous
                (infinite) panel until the saw-cut and the saw-cut timing could not be assessed.
              </p>
            {:else}
              <p class="callout">
                <strong>Cracking check not applicable.</strong> The transverse joint is modeled as active for the whole window, so there is no
                continuous phase in which the slab could crack naturally.
              </p>
            {/if}
            {#if crackCheck.jointActivationHour !== undefined}
              <p class="callout">
                <strong>Joint activation.</strong> The saw-cut joint is predicted to crack through at
                {when(crackCheck.jointActivationHour)}, when the creep-adjusted K<sub>I</sub> at the
                saw-cut tip reaches the fracture toughness; from that hour it is analyzed as a free
                joint.
              </p>
            {/if}
            {#if crackCheck.exceedanceHoursAfterRelief.length}
              <p class="callout">
                <strong>Further cracking expected.</strong> Demand still reaches the tensile strength
                at {crackCheck.exceedanceHoursAfterRelief.length} hour(s) after the joint or crack
                relieved the slab (first: {when(crackCheck.exceedanceHoursAfterRelief[0])}). The model
                forms one crack and does not subdivide the panel further.
              </p>
            {/if}
          {/if}
          {#if analysisCharts.stressDev}
            <div class="chart-block">
              <img src={analysisCharts.stressDev} alt="Stress Development and Cracking Risk" class="chart-image" />
              <p class="chart-caption">
                Governing face: the slab surface, top or bottom, in greater tension at that hour. The
                top surface is in tension when the top is cooler than the bottom (typically
                overnight), the bottom surface when the top is warmer (typically afternoon). Each hour
                the larger creep-adjusted stress (tension positive) is compared with the tensile
                strength.
              </p>
              {#if firstCrackHour !== undefined}
                <p class="chart-caption">
                  The red dashed line marks the first crack at <strong>{when(firstCrackHour)}</strong> —
                  {#if firstCrackAfterRelief}
                    the first hour the creep-adjusted demand reaches the tensile strength after the
                    joint or crack had already relieved the slab, which is where the next crack would
                    form.
                  {:else}
                    the hour the creep-adjusted demand first reached the tensile strength while the
                    slab was still continuous, breaking it.
                  {/if}
                  The blue dashed line, where shown, is the planned saw-cut; the orange dashed line
                  is the latest safe saw-cut time.
                </p>
              {/if}
              {#if elasticStressHidden}
                <p class="chart-caption">
                  The elastic total is omitted from this figure. Without creep relaxation the
                  restrained slab accumulates stress far beyond the creep-adjusted range, so plotting
                  it flattens the curves the cracking check turns on. Its values are tabulated under
                  σ elastic in the hourly results.
                </p>
              {/if}
            </div>
          {/if}
        </div>
        <div class="page-number"><span class="page-stamp">{FOOTER_STAMP}</span><p>{pageNum.stressParams}</p></div>
      </div>

      <!-- Stress charts -->
      <div class="page">
        <div class="page-content">
          <h2 class="page-title">Stress Analysis — Plots</h2>
          <div class="title-rule"></div>
          {#if analysisCharts.stressFibre}
            <div class="chart-block">
              <img src={analysisCharts.stressFibre} alt="Creep-Adjusted Extreme-Fiber Stress" class="chart-image" />
              <p class="chart-caption">Top and bottom extreme-fiber stresses after creep relaxation. A crossing of the two curves marks a diurnal gradient reversal that shifts tension between faces.</p>
            </div>
          {/if}
          {#if analysisCharts.stressKI}
            <div class="chart-block">
              <img src={analysisCharts.stressKI} alt="Mode-I Stress Intensity Factor" class="chart-image" />
              {#if elasticKIHidden}
                <p class="chart-caption">
                  The elastic Kᵢ is omitted for the same reason as the elastic total — it is an
                  unrelaxed reference that would otherwise set the axis.
                </p>
              {/if}
              {#if snap.stressParams.sawcutNormalized === '' || snap.stressParams.sawcutNormalized === 0}
                <p class="chart-caption">Kᵢ is zero without a saw-cut; specify a saw-cut depth to engage the joint fracture-mechanics coefficients.</p>
              {/if}
            </div>
          {/if}
          {#if reportRain.length}
            <p class="chart-caption">
              Hatched bands mark the forecast wet hours ({rainSpanLabel(reportRain)}), where the
              thermal model — and therefore every curve above — no longer tracks the real slab.
            </p>
          {/if}
        </div>
        <div class="page-number"><span class="page-stamp">{FOOTER_STAMP}</span><p>{pageNum.stressCharts}</p></div>
      </div>

      <!-- Stress hourly table -->
      <div class="page">
        <div class="page-content">
          <h2 class="page-title">Stress Analysis — Hourly Results</h2>
          <div class="title-rule"></div>
          <p class="tbl-note">Sampled every 6 hours after placement. ΔT*<sub>c</sub> and ΔT*<sub>g</sub> are the pseudo-temperatures applied to the elastic analysis after the B⁻¹ creep transformation, not the raw thermal differences.</p>
          <table class="data-table compact">
            <thead>
              <tr>
                <th>Hours after placement</th>
                <th class="num">E (psi)</th>
                <th class="num">ΔT*<sub>c</sub> ({tUnit})</th>
                <th class="num">ΔT*<sub>g</sub> ({tUnit})</th>
                <th class="num">σ elastic ({stressUnit})</th>
                <th class="num">σ creep ({stressUnit})</th>
                <th class="num">σ top ({stressUnit})</th>
                <th class="num">σ bottom ({stressUnit})</th>
                <th class="num">σ governing face ({stressUnit})</th>
                <th class="num">Kᵢ creep ({kiUnit})</th>
              </tr>
            </thead>
            <tbody>
              {#each sampleEvery(snap.stress?.hourlyResults, 6) as r (r.hour)}
                {@const ci = (snap.stress?.hourlyResults ?? []).findIndex((x) => x.hour === r.hour)}
                {@const c = (snap.stress?.creepResults ?? [])[ci]}
                <tr>
                  <td class="mono">{r.hour}</td>
                  <td class="mono num">{fmtFixed(r.elasticModulus, 0)}</td>
                  <td class="mono num">{fmtFixed(toDeltaT(r.pseudoUniformTemp), 2)}</td>
                  <td class="mono num">{fmtFixed(toDeltaT(r.pseudoGradientTemp), 2)}</td>
                  <td class="mono num">{fmtFixed(toStress(r.totalStress), 1)}</td>
                  <td class="mono num">{c ? fmtFixed(toStress(c.creepTotalStress), 1) : '—'}</td>
                  <td class="mono num">{c ? fmtFixed(toStress(c.creepStressTop), 1) : '—'}</td>
                  <td class="mono num">{c ? fmtFixed(toStress(c.creepStressBottom), 1) : '—'}</td>
                  <td class="mono num strong">{c ? fmtFixed(toStress(c.creepMaxTensile), 1) : '—'}</td>
                  <td class="mono num">{c ? fmtFixed(toKI(c.creepKI), 3) : '—'}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
        <div class="page-number"><span class="page-stamp">{FOOTER_STAMP}</span><p>{pageNum.stressTable}</p></div>
      </div>
    {/if}

    <!-- Appendices Divider -->
    <div class="page cover-page">
      <div class="cover-content">
        <div class="cover-title-block">
          <h1 class="cover-title">APPENDICES</h1>
        </div>
      </div>
    </div>

    <!-- Appendix A — the hourly weather series the whole analysis is driven by,
         printed in full so a reader can reproduce it. Paginated because 72 rows
         do not fit on one letter page. -->
    {#each weatherPages as rows, pageIdx}
      <div class="page">
        <div class="page-content">
          <h2 class="page-title">
            Appendix A — Hourly {isForecastReport ? 'Forecast' : 'Weather'} Data{weatherPages.length >
            1
              ? ` (${pageIdx + 1} of ${weatherPages.length})`
              : ''}
          </h2>
          <div class="title-rule"></div>

          {#if pageIdx === 0}
            <p class="tbl-note">
              The 72-hour series driving the thermal, maturity and stress analyses, as loaded on the
              Environment tab. Hours are counted from placement (0 = placement hour). Source:
              {#if isForecastReport}
                NOAA/NWS gridded 72-hour forecast{#if snap.forecastMeta}, grid
                  {snap.forecastMeta.gridId}
                  {snap.forecastMeta.gridX},{snap.forecastMeta.gridY}, issued
                  {formatIssuance(snap.forecastMeta)}{/if}.
              {:else if isManualReport}
                user-supplied hourly data entered on the Environment tab (not obtained or checked by
                this tool).
              {:else}
                NOAA hourly climate normals (1991–2020), inverse-distance weighted to the project
                site from
                {snap.weatherStations
                  .map((st) => `${st.name ?? 'station'}${st.ghcnId ? ` (${st.ghcnId})` : ''}`)
                  .join('; ') || 'the nearest stations'}.
              {/if}
              Values are converted to {us ? 'US customary' : 'SI'} units for display; the models run
              on the underlying SI values.
            </p>
          {/if}

          {#if rows.length}
            <table class="data-table compact">
              <thead>
                <tr>
                  <th>Hours after placement</th>
                  <th>Date / time</th>
                  <th class="num">Air temp ({tUnit})</th>
                  <th class="num">Wind ({windUnit})</th>
                  <th class="num">Cloud (%)</th>
                  <th class="num">RH (%)</th>
                  {#if isForecastReport}
                    <th class="num">Precip prob (%)</th>
                    <th class="num">QPF ({precipUnit})</th>
                    <th>Source</th>
                  {/if}
                </tr>
              </thead>
              <tbody>
                {#each rows as row (row.offsetHr)}
                  {@const wet = isForecastReport && isRainHour(row)}
                  <tr class:wet-row={wet}>
                    <td class="mono">{row.offsetHr}</td>
                    <td class="mono">{weatherStamp(row)}</td>
                    <td class="mono num">{fmtOrDash(tempDisplay(row.airTempC), 1)}</td>
                    <td class="mono num">{fmtOrDash(windDisplay(row.windMps), 1)}</td>
                    <td class="mono num">{fmtOrDash(row.cloudPct, 0)}</td>
                    <td class="mono num">{fmtOrDash(row.rhPct, 0)}</td>
                    {#if isForecastReport}
                      <td class="mono num">{fmtOrDash(row.precipProbPct, 0)}</td>
                      <td class="mono num"
                        >{row.precipAmountMm === null || row.precipAmountMm === undefined
                          ? '—'
                          : fmtOrDash(precipDisplay(row.precipAmountMm), us ? 3 : 2)}</td>
                      <td>{row.estimated ? 'estimated' : 'forecast'}</td>
                    {/if}
                  </tr>
                {/each}
              </tbody>
            </table>

            {#if pageIdx === weatherPages.length - 1}
              {#if isForecastReport && reportRain.length}
                <p class="tbl-note">
                  Shaded rows are hours the forecast treats as wet (probability ≥ 50% or more than
                  0.5 mm of accumulation): {rainSpanLabel(reportRain)}. The thermal model has no
                  rainfall term, so results from {reportRain[0].startHour} h after placement onward
                  are not reliable.
                </p>
              {/if}
              {#if isForecastReport && snap.forecastMeta && snap.forecastMeta.estimatedLeadingHours > 0}
                <p class="tbl-note">
                  The first {snap.forecastMeta.estimatedLeadingHours} hour(s) preceded the issued
                  forecast and were held at the earliest available value; they are marked
                  "estimated".
                </p>
              {/if}
            {/if}
          {:else}
            <p class="no-data-message">
              No hourly weather data available. Run the lookup on the Environment tab and click
              "Update PDF" to populate this appendix.
            </p>
          {/if}
        </div>
        <div class="page-number"><span class="page-stamp">{FOOTER_STAMP}</span><p>{pageNum[`appendixA${pageIdx}`]}</p></div>
      </div>
    {/each}

  </div>
</div>

<!-- Offscreen Plotly render targets — outside paper-preview so they are never
     captured by html2pdf. Charts are rendered here then exported to PNG. -->
<div class="offscreen" aria-hidden="true">
  <div bind:this={offDoh} style="width:1000px;height:360px;"></div>
  <div bind:this={offHeat} style="width:1000px;height:360px;"></div>
  <div bind:this={offStrength} style="width:1000px;height:360px;"></div>
  <div bind:this={offThermal} style="width:1000px;height:480px;"></div>
  <div bind:this={offStressDev} style="width:1000px;height:400px;"></div>
  <div bind:this={offStressFibre} style="width:1000px;height:360px;"></div>
  <div bind:this={offStressKI} style="width:1000px;height:360px;"></div>
  <!-- Narrative measurer: same width and type as a page's text column. -->
  <div bind:this={narrativeMeasure} style="width:6.5in;">
    {#each NARRATIVE_KEYS as key}
      <!-- eslint-disable-next-line svelte/no-at-html-tags -->
      <div class="narrative narrative-measure" data-narrative={key}>{@html analysisNarratives[key] ?? ''}</div>
    {/each}
  </div>
</div>

<style>
  .toolbar {
    display: flex;
    justify-content: flex-end;
    gap: 0.75rem;
    padding: 1rem 2rem;
    background-color: #f3f4f6;
    border-bottom: 1px solid #e5e7eb;
  }

  .update-btn {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.625rem 1.25rem;
    background-color: white;
    color: #2563eb;
    border: 1.5px solid #2563eb;
    border-radius: 0.5rem;
    font-weight: 500;
    font-size: 0.875rem;
    cursor: pointer;
    transition: background-color 0.2s, color 0.2s;
  }

  .update-btn:hover {
    background-color: #eff6ff;
  }

  .update-btn:active {
    background-color: #dbeafe;
  }

  .update-btn:disabled {
    color: #93c5fd;
    border-color: #93c5fd;
    cursor: not-allowed;
  }

  .update-btn.dirty {
    animation: update-pulse 1.8s ease-in-out infinite;
  }

  @keyframes update-pulse {
    0%, 100% {
      background-color: white;
      color: #2563eb;
      border-color: #2563eb;
      box-shadow: none;
    }
    50% {
      background-color: #dbeafe;
      color: #1d4ed8;
      border-color: #1d4ed8;
      box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.2);
    }
  }

  .download-btn {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.625rem 1.25rem;
    background-color: #2563eb;
    color: white;
    border: none;
    border-radius: 0.5rem;
    font-weight: 500;
    font-size: 0.875rem;
    cursor: pointer;
    transition: background-color 0.2s;
  }

  .download-btn:hover {
    background-color: #1d4ed8;
  }

  .download-btn:active {
    background-color: #1e40af;
  }

  .download-btn:disabled {
    background-color: #93c5fd;
    cursor: not-allowed;
  }

  .spinner {
    animation: spin 1s linear infinite;
  }

  @keyframes spin {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }

  .report-container {
    display: flex;
    justify-content: center;
    padding: 2rem;
    background-color: #e5e7eb;
    height: 85vh;
    overflow-y: auto;
  }

  .paper-preview {
    width: 8.5in;
    font-family: 'Calibri', 'Carlito', sans-serif;
    font-size: 12pt;
    line-height: 1.5;
    zoom: 0.75;
    color: #000000;
  }

  /* Offscreen Plotly capture targets */
  .offscreen {
    position: absolute;
    left: -100000px;
    top: 0;
    width: 1000px;
    height: 0;
    overflow: hidden;
    pointer-events: none;
  }

  /* ---- Shared page styles ---- */
  .page {
    width: 8.5in;
    height: 11in;
    background: white;
    box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1),
                0 2px 4px -1px rgba(0, 0, 0, 0.06),
                0 10px 15px -3px rgba(0, 0, 0, 0.1);
    border-radius: 2px;
    overflow: hidden;
    position: relative;
    box-sizing: border-box;
    margin-bottom: 2rem;
  }

  .page:last-child {
    margin-bottom: 0;
  }

  .page-content {
    padding: 1in;
    padding-bottom: 0;
    height: calc(11in - 1in);
    box-sizing: border-box;
  }

  .page-number {
    position: absolute;
    bottom: 1in;
    left: 1in;
    right: 1in;
    text-align: center;
  }

  .page-number p {
    font-size: 12pt;
    color: #000000;
  }

  /* Version stamp on the running footer: a page photocopied out of the report
     still says which calculations produced it. Sits left of the centered page
     number rather than displacing it. */
  .page-stamp {
    position: absolute;
    left: 0;
    top: 2pt;
    font-size: 7.5pt;
    color: #555555;
  }

  /* Per-analysis version, under the heading of each theory page. */
  .module-stamp {
    font-size: 9pt;
    color: #555555;
    margin: -12pt 0 14pt 0;
  }

  .page-title {
    font-size: 16pt;
    font-weight: 700;
    color: #000000;
    margin: 0;
    padding: 0;
  }

  .title-rule {
    width: 100%;
    height: 2px;
    background-color: #000000;
    margin-top: 6pt;
    margin-bottom: 18pt;
  }

  /* ---- Cover page ---- */
  .cover-page {
    display: flex;
    flex-direction: column;
  }

  .cover-content {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 1in;
    box-sizing: border-box;
  }

  .cover-title-block {
    text-align: center;
  }

  .cover-title {
    font-size: 24pt;
    font-weight: 700;
    color: #000000;
    margin: 0;
    line-height: 1.3;
  }

  .cover-divider {
    width: 4in;
    height: 3px;
    background-color: #000000;
    margin: 1.5rem auto;
  }

  .cover-project-name {
    font-size: 18pt;
    font-weight: 700;
    color: #000000;
    margin: 0 0 0.5rem 0;
  }

  .cover-meta {
    font-size: 12pt;
    color: #000000;
    margin: 0 0 0.35rem 0;
  }

  .cover-location {
    font-size: 16pt;
    color: #000000;
    margin: 0 0 0.5rem 0;
  }

  .cover-description {
    max-width: 5.5in;
    margin: 24pt auto 0 auto;
    font-size: 10pt;
    color: #000000;
    text-align: left;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .cover-description p {
    margin: 0;
  }

  .cover-description-label {
    font-weight: 700;
    margin-bottom: 4pt !important;
  }

  .cover-date {
    font-size: 16pt;
    color: #000000;
    margin: 0;
  }

  .cover-version {
    font-size: 11pt;
    color: #000000;
    margin: 18pt 0 0 0;
  }

  .cover-build {
    font-size: 9pt;
    color: #555555;
    margin: 2pt 0 0 0;
  }

  .cover-footer {
    padding: 0 1in 1in 1in;
    text-align: center;
  }

  .cover-footer p {
    font-size: 12pt;
    color: #000000;
    line-height: 1.6;
    margin: 0;
  }

  /* ---- Table of Contents ---- */
  .toc-list {
    margin-top: 1rem;
  }

  .toc-entry {
    display: flex;
    align-items: baseline;
    margin-bottom: 1rem;
    font-size: 12pt;
    color: #000000;
  }

  .toc-entry-indent {
    padding-left: 0.25in;
  }

  .toc-label {
    white-space: nowrap;
  }

  .toc-dots {
    flex: 1;
    overflow: hidden;
    white-space: nowrap;
    color: #000000;
    font-size: 12pt;
    letter-spacing: 0.2em;
  }

  .toc-page {
    white-space: nowrap;
    color: #000000;
  }

  /* ---- Section pages ---- */
  /* Everything that renders as a run of text states `display` and `width`
     itself. These elements sit between tables and images where a shrink-to-fit
     box is indistinguishable from a layout bug. */
  .section-subheading {
    display: block;
    width: 100%;
    font-family: Calibri, sans-serif;
    font-size: 14pt;
    font-weight: bold;
    color: #000000;
    margin-top: 18pt;
    margin-bottom: 6pt;
  }

  /* First subheading under the title rule, which already provides the gap. */
  .first-subheading {
    margin-top: 0;
  }

  .no-data-message {
    display: block;
    width: 100%;
    font-family: Calibri, sans-serif;
    font-size: 12pt;
    color: #666;
    margin-top: 12pt;
    font-style: italic;
  }

  /* ---- Disclaimer / acknowledgement prose ---- */
  .legal-para {
    display: block;
    width: 100%;
    font-family: Calibri, sans-serif;
    font-size: 10.5pt;
    line-height: 1.45;
    color: #000000;
    margin: 0 0 7pt 0;
    text-align: justify;
  }

  /* Changelog lines read as a list, not as body prose. */
  .changelog-entry {
    text-align: left;
    margin-bottom: 5pt;
  }

  /* ---- Narrative (theory) paragraphs ---- */
  .narrative {
    font-family: Calibri, sans-serif;
    font-size: 11pt;
    color: #000000;
    line-height: 1.5;
  }

  .narrative :global(p) {
    margin: 0 0 9pt 0;
    text-align: justify;
  }

  .narrative-measure {
    position: relative;
    display: flow-root;
  }

  .narrative :global(.katex-display) {
    margin: 8pt 0;
    font-size: 11pt;
  }

  /* ---- Analysis charts ---- */
  .chart-block {
    margin: 0 0 12pt 0;
    width: 100%;
  }

  /* Captions sit directly above tables. `display`/`width` are pinned because a
     block that shrink-wraps here collapses to one word per line — the class was
     previously named `table-caption`, which Tailwind also defines as
     `display: table-caption`, wrapping the paragraph in its own anonymous table
     box. Named out of that collision and stated explicitly so no future utility
     class can reintroduce it. */
  .chart-caption,
  .narrative-note {
    font-family: Calibri, sans-serif;
    font-size: 11pt;
    color: #333;
    margin: 10pt 0 0 0;
    line-height: 1.45;
  }

  .tbl-note {
    display: block;
    width: 100%;
    font-family: Calibri, sans-serif;
    font-size: 9.5pt;
    color: #555;
    margin: 4pt 0 10pt 0;
    line-height: 1.4;
    text-align: left;
  }

  .callout {
    display: block;
    width: 100%;
    box-sizing: border-box;
    font-family: Calibri, sans-serif;
    font-size: 11pt;
    color: #000000;
    background-color: #eff6ff;
    border: 1px solid #bfdbfe;
    border-radius: 3px;
    padding: 8pt 10pt;
    margin: 10pt 0;
  }

  /* Same box, for the caveats that are warnings rather than results. */
  .callout-warn {
    background-color: #f0f9ff;
    border-color: #7dd3fc;
  }

  /* ---- Environment section ---- */
  .env-info {
    font-family: Calibri, sans-serif;
    font-size: 12pt;
    color: #000000;
    margin-top: 12pt;
    margin-bottom: 12pt;
    line-height: 1.5;
  }

  .env-label {
    font-weight: normal;
  }

  .env-value {
    font-weight: bold;
  }

  .env-coords {
    font-weight: normal;
    color: #666;
  }

  .env-caveat {
    font-style: italic;
    color: #666;
    font-size: 9pt;
  }

  .weather-table-wrapper {
    margin-top: 12pt;
    overflow-x: auto;
  }

  .weather-table {
    width: 100%;
    border-collapse: collapse;
    font-family: Calibri, sans-serif;
    font-size: 10pt;
    color: #000000;
  }

  .weather-table th {
    background-color: #f3f4f6;
    padding: 6pt 8pt;
    text-align: left;
    font-weight: bold;
    border: 1px solid #d1d5db;
  }

  .weather-table td {
    padding: 6pt 8pt;
    border: 1px solid #d1d5db;
  }

  .station-name {
    font-weight: bold;
  }

  .station-id {
    font-size: 8pt;
    color: #666;
  }

  .charts-container {
    display: flex;
    flex-direction: column;
    gap: 12pt;
    margin-top: 12pt;
  }

  .chart-wrapper {
    width: 100%;
    max-width: 100%;
    overflow: hidden;
  }

  .chart-image {
    width: 100%;
    height: auto;
    display: block;
  }

  /* ---- Construction Summary: saw-cut timing risk badge ---- */
  .risk-line {
    font-family: Calibri, sans-serif;
    font-size: 13pt;
    font-weight: 700;
    margin: 4pt 0 10pt 0;
  }

  .risk-badge {
    display: inline-block;
    padding: 2pt 10pt;
    border-radius: 10pt;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

  .risk-low {
    background-color: #16a34a;
    color: #ffffff;
  }

  .risk-moderate {
    background-color: #fbbf24;
    color: #451a03;
  }

  .risk-high {
    background-color: #dc2626;
    color: #ffffff;
  }

  /* ---- Project Information section ---- */
  .info-grid {
    display: flex;
    flex-direction: column;
    gap: 5pt;
    margin-bottom: 18pt;
  }

  .info-row {
    display: flex;
    align-items: baseline;
  }

  .info-label {
    font-weight: 700;
    min-width: 200pt;
    color: #000000;
  }

  .info-value {
    color: #000000;
  }

  .map-section {
    margin-top: 18pt;
  }

  .map-title {
    font-size: 14pt;
    font-weight: 700;
    color: #000000;
    margin: 0 0 12pt 0;
  }

  .map-container {
    width: 100%;
    height: 260pt;
    border: 1px solid #000000;
  }

  /* ---- Hydration model section ---- */
  .hydration-equation {
    margin: 10pt 0 14pt 0;
    text-align: center;
  }

  .hydration-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 10pt;
    color: #000000;
    margin-bottom: 6pt;
  }

  .hydration-table th {
    background-color: #f3f4f6;
    padding: 5pt 8pt;
    text-align: left;
    font-weight: bold;
    border: 1px solid #d1d5db;
  }

  .hydration-table td {
    padding: 4pt 8pt;
    border: 1px solid #d1d5db;
  }

  .hydration-table .mono {
    font-family: 'Courier New', monospace;
  }

  .hydration-table .constant-row td {
    color: #555;
    background-color: #fafafa;
  }

  .hydration-table .result-final td {
    font-weight: bold;
    background-color: #eff6ff;
  }

  /* ---- Analysis data tables ---- */
  .data-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 10pt;
    color: #000000;
    margin-bottom: 6pt;
  }

  .data-table.compact {
    font-size: 8.5pt;
  }

  .data-table th {
    background-color: #f3f4f6;
    padding: 5pt 7pt;
    text-align: left;
    font-weight: bold;
    border: 1px solid #d1d5db;
  }

  .data-table td {
    padding: 4pt 7pt;
    border: 1px solid #d1d5db;
  }

  .data-table.compact th,
  .data-table.compact td {
    padding: 3pt 4pt;
  }

  .data-table .num {
    text-align: right;
  }

  .data-table .mono {
    font-family: 'Courier New', monospace;
  }

  /* Source paths on the provenance page: set smaller so a 40-character path
     does not take the column width from the analysis names beside it. */
  .data-table .path {
    font-family: 'Courier New', monospace;
    font-size: 8pt;
    word-break: break-all;
  }

  .data-table .strong {
    font-weight: bold;
    background-color: #eff6ff;
  }

  /* Forecast hours the thermal model cannot be trusted for. */
  .data-table tr.wet-row td {
    background-color: #f0f9ff;
  }
</style>
