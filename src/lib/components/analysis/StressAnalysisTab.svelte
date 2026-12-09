<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { browser } from '$app/environment';
  import {
    projectInfo,
    materials,
    slabLayout,
    maturityResultsStore,
    thermalGradientResults,
    hydrationModelResults,
    stressParams,
    updateStressParams,
    DEFAULT_STRESS_PARAMS,
    stressResults,
    sawCutWindow,
    weatherHourlyData
  } from '$lib/stores/form';
  import { unitSystem } from '$lib/stores/units';
  import {
    effectiveKValue, mrFromCbr, AASHTO_CBR_LIMIT, type SubgradeInputMode
  } from '$lib/models/stress/subgrade';
  import { rainPeriods, rainHourCount, rainSpanLabel } from '$lib/utils/precip';
  import { evaporationAssessment } from '$lib/stores/evaporation';
  import { EVAP_LIMIT_KG, EVAP_CAUTION_KG, KG_M2_H_TO_LB_FT2_H, hourSpanLabel } from '$lib/utils/evaporation';
  import WeatherSourceBadge from '$lib/components/ui/WeatherSourceBadge.svelte';
  import FieldHelp from '$lib/components/ui/FieldHelp.svelte';
  import { checkLimit, describeRange } from '$lib/guidance/validate';
  import { sharedInputErrors } from '$lib/stores/validation';
  import {
    K_VALUE_PRESETS,
    K_VALUE_REFERENCE,
    presetKPci,
    FRICTION_REFERENCE_TABLE,
    FRICTION_REFERENCE,
    BOND_BREAKER_TABLE,
    BOND_BREAKER_REFERENCE,
    CTE_COMPONENT_TABLE,
    CTE_REFERENCE
  } from '$lib/guidance/inputGuidance';
  import { runStressModel } from '$lib/models/stress/run';
  import { buildStressInput } from '$lib/models/stress/inputs';
  import type { CreepModel } from '$lib/models/stress/types';
  import { sawCutHour, describeHour } from '$lib/utils/time';
  import { assessSawCutWindow, type SawCutRisk } from '$lib/models/stress/sawcut';
  import {
    resolveCementSystem,
    getSetTimeHours,
    type CementType,
    type SCMType
  } from '$lib/models/hydration/concreteMaturity';
  import type { Layout, Data, Shape, Annotations } from 'plotly.js';

  // ── Display-unit helpers ───────────────────────────────────────────────
  // Module stresses are computed in psi and KI in psi·in^0.5 (US canonical);
  // results are converted for display only.
  let sys: 'us' | 'metric' = 'us';
  $: sys = $unitSystem;

  const PSI_TO_MPA = 0.00689476;
  const KI_US_TO_SI = 0.00109877; // psi·in^0.5 → MPa·m^0.5
  const PCI_TO_MPA_PER_M = 0.271447; // psi/in → MPa/m (subgrade k)

  $: stressUnit = sys === 'us' ? 'psi' : 'MPa';
  $: kiUnit     = sys === 'us' ? 'psi·in½' : 'MPa·m½';
  $: tUnit      = sys === 'us' ? '°F' : '°C';

  // Reactive (not const) so table cells calling them re-render on unit toggle.
  $: toStress = (psi: number) => (sys === 'us' ? psi : psi * PSI_TO_MPA);
  $: toKI     = (v: number)   => (sys === 'us' ? v : v * KI_US_TO_SI);
  $: toDeltaT = (dF: number)  => (sys === 'us' ? dF : (dF * 5) / 9);
  // Subgrade k is stored in psi/in; under metric it is shown and entered in MPa/m.
  $: kUnit    = sys === 'us' ? 'psi/in' : 'MPa/m';
  $: kDisplay = sys === 'us'
    ? $stressParams.kValue
    : Number(($stressParams.kValue * PCI_TO_MPA_PER_M).toFixed(1));
  function onKChange(e: Event) {
    const v = (e.currentTarget as HTMLInputElement).valueAsNumber;
    if (!Number.isFinite(v)) return;
    updateStressParams({ kValue: sys === 'us' ? v : v / PCI_TO_MPA_PER_M });
  }

  // Subgrade support may be entered as k, M_R or CBR; M_R and CBR are converted
  // to k with the AASHTO (1993) relations before the model runs (see subgrade.ts).
  // M_R is stored in psi and shown in MPa under metric.
  $: mrUnit    = sys === 'us' ? 'psi' : 'MPa';
  $: mrDisplay = sys === 'us'
    ? $stressParams.subgradeMrPsi
    : Number(($stressParams.subgradeMrPsi * PSI_TO_MPA).toFixed(1));
  function onMrChange(e: Event) {
    const v = (e.currentTarget as HTMLInputElement).valueAsNumber;
    updateStressParams({ subgradeMrPsi: !Number.isFinite(v) ? NaN : sys === 'us' ? v : v / PSI_TO_MPA });
  }
  function onCbrChange(e: Event) {
    const v = (e.currentTarget as HTMLInputElement).valueAsNumber;
    updateStressParams({ subgradeCbr: Number.isFinite(v) ? v : NaN });
  }
  $: effectiveK = effectiveKValue($stressParams);
  $: effectiveKShown = !Number.isFinite(effectiveK)
    ? '—'
    : sys === 'us'
      ? `${effectiveK.toFixed(0)} psi/in`
      : `${(effectiveK * PCI_TO_MPA_PER_M).toFixed(1)} MPa/m`;
  $: derivedMrShown = sys === 'us'
    ? `${mrFromCbr($stressParams.subgradeCbr).toFixed(0)} psi`
    : `${(mrFromCbr($stressParams.subgradeCbr) * PSI_TO_MPA).toFixed(1)} MPa`;

  // ── CTE: entered as ×10⁻⁶ per degree (stored as 1/°F) ─────────────────
  // Typing the full value (5.5e-6) also works: anything smaller than 0.001 is
  // taken as already per-degree and scaled up.
  $: cteUnit = sys === 'us' ? '×10⁻⁶ /°F' : '×10⁻⁶ /°C';
  $: cteDisplay = Number.isFinite($stressParams.coteF)
    ? Number(($stressParams.coteF * 1e6 * (sys === 'us' ? 1 : 1.8)).toFixed(2))
    : '';
  function onCteChange(e: Event) {
    let v = (e.currentTarget as HTMLInputElement).valueAsNumber;
    if (!Number.isFinite(v)) {
      updateStressParams({ coteF: NaN });
      return;
    }
    if (v !== 0 && Math.abs(v) < 1e-3) v *= 1e6;
    updateStressParams({ coteF: (sys === 'us' ? v : v / 1.8) * 1e-6 });
  }
  /** Picks a typical k from the reference list (stored psi/in). */
  function onKPreset(e: Event) {
    const el = e.currentTarget as HTMLSelectElement;
    const preset = K_VALUE_PRESETS.find((p) => p.id === el.value);
    if (preset) updateStressParams({ kValue: presetKPci(preset.mpaPerM) });
    el.value = '';
  }
  $: kPresetShown = (mpaPerM: number) =>
    sys === 'us' ? `${presetKPci(mpaPerM)} psi/in` : `${mpaPerM} MPa/m`;

  // ── Hard input limits (see $lib/guidance/limits.ts) ───────────────────
  // Any error here disables the Run button until it is corrected.
  const sig = (v: number) => Number(v.toPrecision(4));
  $: fmtStress = (psi: number) => (sys === 'us' ? `${sig(psi)} psi` : `${sig(psi * PSI_TO_MPA)} MPa`);
  $: fmtK = (pci: number) => (sys === 'us' ? `${sig(pci)} psi/in` : `${sig(pci * PCI_TO_MPA_PER_M)} MPa/m`);
  $: fmtCte = (microPerF: number) =>
    sys === 'us' ? `${sig(microPerF)} ×10⁻⁶ /°F` : `${sig(microPerF * 1.8)} ×10⁻⁶ /°C`;
  $: paramErrors = (() => {
    const p = $stressParams;
    return {
      setHour: checkLimit('setHour', setHour),
      matureModulusPsi: checkLimit('matureModulusPsi', p.matureModulusPsi, { fmt: fmtStress }),
      poissonRatio: checkLimit('poissonRatio', p.poissonRatio),
      cote: checkLimit('coteMicroPerF', p.coteF * 1e6, { fmt: fmtCte }),
      kValue: p.subgradeInput === 'k' ? checkLimit('kValue', p.kValue, { fmt: fmtK }) : null,
      subgradeMrPsi:
        p.subgradeInput === 'mr' ? checkLimit('subgradeMrPsi', p.subgradeMrPsi, { fmt: fmtStress }) : null,
      subgradeCbr: p.subgradeInput === 'cbr' ? checkLimit('subgradeCbr', p.subgradeCbr) : null,
      frictionCoefficient: checkLimit('frictionCoefficient', p.frictionCoefficient),
      sawcutNormalized: checkLimit('sawcutNormalized', p.sawcutNormalized, { allowBlank: true }),
      creepA1: checkLimit('creepA1', p.creepA1),
      agingCoefficient:
        p.creepModel === 'aemm' ? checkLimit('agingCoefficient', p.agingCoefficient) : null
    };
  })();
  $: limitErrors = [
    ...Object.values(paramErrors).filter((e): e is string => !!e),
    ...$sharedInputErrors.stressBlocking
  ];

  // ── Advanced inputs: leave at default unless test data exist ──────────
  const ADVANCED_KEYS = [
    'matureModulusPsi',
    'poissonRatio',
    'frictionCoefficient',
    'creepA1',
    'creepModel',
    'agingCoefficient',
    'cebFipS'
  ] as const;
  $: advancedChanged = ADVANCED_KEYS.filter((k) => $stressParams[k] !== DEFAULT_STRESS_PARAMS[k]).length;
  $: advancedHasError = !!(
    paramErrors.matureModulusPsi ||
    paramErrors.poissonRatio ||
    paramErrors.frictionCoefficient ||
    paramErrors.creepA1 ||
    paramErrors.agingCoefficient
  );
  let advancedOpen = false;
  $: if (advancedHasError) advancedOpen = true;
  function resetAdvanced() {
    const patch: Record<string, unknown> = {};
    for (const k of ADVANCED_KEYS) patch[k] = DEFAULT_STRESS_PARAMS[k];
    updateStressParams(patch);
  }

  // ── Run state ──────────────────────────────────────────────────────────
  let isRunning = false;
  let runError = '';
  let hasRun = false;
  let issues: string[] = [];
  let notes: string[] = [];

  // ── Final set time (elapsed hours after placement) — default from the
  // cement-system × curing-temperature table in the maturity model. It is the
  // stress-free origin: the hour from which the slab carries stress and gains
  // tensile strength, which is final set (ASTM C403), not initial set.
  // Pure so the reactive seed below can track its $materials/$projectInfo deps
  // (a function body's store reads are NOT tracked by a `$:` that just calls it).
  /** Curing temperature assumed for the default before a placement temperature is entered. */
  const SET_TIME_FALLBACK_F = 73;
  function computeSetHour(
    mat: { cementType: string; scm: string },
    proj: { deliveryTempF: number | '' }
  ): number {
    try {
      const ct: CementType =
        mat.cementType === 'Type I/II with 5% limestone'
          ? 'Type I/II w/ 5% Limestone'
          : (mat.cementType as CementType);
      const scmMap: Record<string, SCMType> = {
        None: 'None',
        '25% C Ash': '25% C Ash',
        '25% F ash': '25% F Ash',
        '25% slag': '25% GGBFS'
      };
      const scmType = scmMap[mat.scm] ?? 'None';
      const systemKey = resolveCementSystem(ct, scmType);
      const curingF =
        typeof proj.deliveryTempF === 'number' ? proj.deliveryTempF : SET_TIME_FALLBACK_F;
      const curingC = (curingF - 32) * (5 / 9);
      return getSetTimeHours(systemKey, curingC);
    } catch {
      return 8;
    }
  }
  // Re-seed the set-time default from upstream inputs (since all tabs mount at
  // once, the stores are empty at init) until the user edits the field.
  let userTouchedSetHour = false;
  let setHour = Math.max(1, computeSetHour($materials, $projectInfo));
  $: smartSetHour = Math.max(1, computeSetHour($materials, $projectInfo));
  $: if (!userTouchedSetHour && smartSetHour !== setHour) setHour = smartSetHour;

  // ── Plotly ───────────────────────────────────────────────────────────────
  let Plotly: any = null;
  let plotlyReady = false;
  let chartStress: HTMLDivElement | null = null;
  let chartFibre: HTMLDivElement | null = null;
  let chartKI: HTMLDivElement | null = null;

  // ── Prerequisite checklist ───────────────────────────────────────────────
  $: missingInputs = (() => {
    const m: string[] = [];
    if (!$thermalGradientResults?.results?.length)
      m.push('Run the Temperature Gradient model in the Results tab.');
    if (!$maturityResultsStore?.length)
      m.push('Run the Concrete Maturity model in the Materials tab.');
    if (!$slabLayout.thickness) m.push('Enter slab thickness in the Slab Layout tab.');
    if (!$slabLayout.jointSpacing) m.push('Enter joint spacing in the Slab Layout tab.');
    return m;
  })();

  function alphaUltimate(): number {
    const sf = $hydrationModelResults['schindler-folliard'];
    if (sf && typeof sf.alpha_u === 'number' && sf.alpha_u > 0) return sf.alpha_u;
    // Fall back to the maturity series' own asymptote, else literature value.
    const series = $maturityResultsStore ?? [];
    const maxAlpha = series.reduce((mx, r) => Math.max(mx, r.degreeOfHydration), 0);
    return maxAlpha > 0 ? maxAlpha : 0.87;
  }

  // Saw-cut (Slab Layout tab, whole hours after placement) → stress-model hour
  // index. Drives the infinite-slab → jointed regime switch; undefined when
  // unset (joint then active throughout).
  $: sawCutHourIndex = sawCutHour($slabLayout.sawCutHoursAfter);

  // ── Hours shown to the user ──────────────────────────────────────────────
  // Every hour is whole hours after placement; a quoted time adds the clock.
  $: when = (hour: number) => describeHour(hour, $projectInfo.date, $projectInfo.startHour);

  function buildArgs() {
    const p = $stressParams;
    return {
      startHour: setHour,
            slab: {
        thicknessIn: $slabLayout.thickness as number,
        jointSpacingFt: $slabLayout.jointSpacing as number,
        poissonRatio: p.poissonRatio,
        coteF: p.coteF,
        kValue: effectiveKValue(p),
        frictionCoefficient: p.frictionCoefficient
      },
      matureModulusPsi: p.matureModulusPsi,
      alphaUltimate: alphaUltimate(),
      sawcutNormalized:
        p.sawcutNormalized === '' ? undefined : (p.sawcutNormalized as number),
      sawCutHour: sawCutHourIndex,
      maturity: ($maturityResultsStore ?? []).map((r) => ({
        hour: r.hour,
        degreeOfHydration: r.degreeOfHydration,
        // Cracking capacity: lets the model break the slab (natural crack) once
        // the demand reaches the strength instead of carrying an ever-growing
        // infinite-slab stress to the saw-cut hour.
        strength: r.strength,
        // Fracture toughness: lets the model decide when the saw-cut joint cracks
        // through and starts working as a free joint.
        kic: r.kic
      })),
      thermal: ($thermalGradientResults?.results ?? []).map((r) => ({ temps: r.temps })),
      creep: {
        a1: p.creepA1,
        creepModel: p.creepModel,
        agingCoefficient: p.agingCoefficient,
        cebFipS: p.cebFipS
      }
    };
  }

  async function runAnalysis() {
    if (limitErrors.length) {
      runError = 'Correct the highlighted inputs before running.';
      return;
    }
    isRunning = true;
    runError = '';
    issues = [];
    notes = [];
    try {
      const { input, issues: iss, notes: nts } = buildStressInput(buildArgs());
      issues = iss;
      notes = nts;
      if (!input) {
        runError = 'Could not assemble model inputs — see issues below.';
        hasRun = false;
        return;
      }
      const out = runStressModel(input);
      stressResults.set(out);
      sawCutWindow.set(assessSawCutWindow(input));
      hasRun = true;
      await tick();
      await renderCharts();
    } catch (e) {
      runError = e instanceof Error ? e.message : String(e);
      hasRun = false;
    } finally {
      isRunning = false;
    }
  }

  // ── Charts ─────────────────────────────────────────────────────────────
  const baseLayout: Partial<Layout> = {
    height: 360,
    margin: { t: 40, r: 20, b: 50, l: 70 },
    paper_bgcolor: 'white',
    plot_bgcolor: 'white',
    hovermode: 'x unified',
    legend: { orientation: 'h', y: -0.2 }
  };
  const cfg = { responsive: true, displaylogo: false };

  // ── Axis scaling: keeping the elastic reference off the y-axis ───────────
  //
  // The elastic traces carry no creep relaxation, so a restrained slab piles up
  // stress with nothing to shed it into — they routinely run one to two orders
  // of magnitude above the creep-adjusted results plotted beside them. Letting
  // Plotly autoscale across both flattens the curves the chart is actually
  // about. Past `ELASTIC_SWAMP_FACTOR` the reference trace therefore starts as
  // `legendonly`: still listed, one click away, and Plotly re-autoscales to fit
  // it when the user asks for it.
  const ELASTIC_SWAMP_FACTOR = 3;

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
   * Would plotting `reference` alongside `primary` stretch the y-axis well past
   * what the primary curves need? Measured on the combined spread rather than
   * the reference's own, so a curve that merely sits far off-center counts too.
   */
  function swampsAxis(reference: number[], primary: (number | null | undefined)[]): boolean {
    const primarySpan = span(primary);
    if (primarySpan <= 0) return false; // nothing worth protecting
    return span([...primary, ...reference]) > ELASTIC_SWAMP_FACTOR * primarySpan;
  }

  /** Set by `renderCharts` — drives the "why is it missing?" captions below. */
  let elasticStressHidden = false;
  let elasticKIHidden = false;

  function strengthByHour(): Map<number, number> {
    const m = new Map<number, number>();
    for (const r of $maturityResultsStore ?? []) m.set(r.hour, r.strength);
    return m;
  }

  // Hour of the first crack anywhere in the window. Normally that is the natural
  // crack — the slab breaking on its own while still continuous. When it survives
  // to the saw-cut, the first crack is instead the first hour the *relieved* slab
  // still reaches its tensile strength: the model forms one crack and does not
  // subdivide further, so those hours are where the next crack would go.
  $: firstCrackHour = (() => {
    const c = $stressResults?.cracking;
    if (!c) return undefined;
    return c.naturalCrackHour ?? c.exceedanceHoursAfterRelief?.[0];
  })();
  // True when that hour came from the post-relief exceedance list rather than a
  // natural crack, so the marker can say which kind of crack it is.
  $: firstCrackAfterRelief =
    firstCrackHour !== undefined && $stressResults?.cracking?.naturalCrackHour === undefined;

  // Vertical markers for the two events that define the regime switches: the
  // planned saw-cut and the first crack.
  function eventShapes(): { shapes: Partial<Shape>[]; annotations: Partial<Annotations>[] } {
    const shapes: Partial<Shape>[] = [];
    const annotations: Partial<Annotations>[] = [];
    const cut = $stressResults?.cracking?.sawCutHour;
    const crack = firstCrackHour;
    const latest = $sawCutWindow?.latestSafeHour;
    const mark = (hour: number, color: string, text: string, yAnchor: number) => {
      shapes.push({
        type: 'line',
        x0: hour,
        x1: hour,
        yref: 'paper',
        y0: 0,
        y1: 1,
        line: { color, width: 1.5, dash: 'dash' }
      });
      annotations.push({
        x: hour,
        y: yAnchor,
        yref: 'paper',
        text,
        showarrow: false,
        font: { size: 10, color },
        bgcolor: 'rgba(255,255,255,0.75)',
        xanchor: 'left'
      });
    };
    if (typeof cut === 'number') mark(cut, '#2563eb', `saw-cut (+${cut} h)`, 1.02);
    if (typeof crack === 'number')
      mark(
        crack,
        '#b91c1c',
        firstCrackAfterRelief
          ? `first crack (+${crack} h, after joint)`
          : `first crack (+${crack} h)`,
        0.94
      );
    if (typeof latest === 'number' && $sawCutWindow?.status === 'window')
      mark(latest, '#d97706', `latest safe cut (+${latest} h)`, 0.86);
    const activation = $stressResults?.cracking?.jointActivationHour;
    if (typeof activation === 'number')
      mark(activation, '#059669', `joint cracks through (+${activation} h)`, 0.78);
    return { shapes, annotations };
  }

  // ── Rainfall caveat ──────────────────────────────────────────────────────
  //
  // The illitherm thermal model has no rainfall term: no evaporative cooling
  // from a wetted surface, no latent-heat sink from standing water, no loss of
  // incoming radiation under a rain shaft. Every result on this tab descends
  // from its slab temperatures, so once precipitation starts they stop tracking
  // reality — and because the model integrates forward, the error persists
  // through every later hour, not just the wet ones.
  //
  // The tool cannot model that, so it marks it: hatched bands over the wet
  // hours and a warning above the charts.
  //
  // The rows are read directly rather than gated on `$weatherSource`, because
  // they already answer the question: only the live-forecast path ever carries
  // precipitation fields, so climate-normals rows are dry by construction and
  // there is no way for a source flag and its data to disagree here.

  // Plotly derives the pattern's background from `fillcolor`, so a band reads as
  // a light tint carrying crisp diagonals — legible as a flagged region without
  // hiding the curves that cross it.
  const RAIN_FILL = 'rgba(2,132,199,0.07)';
  const RAIN_HATCH = 'rgba(2,132,199,0.5)';

  $: rainSpans = rainPeriods($weatherHourlyData);
  $: rainStartHour = rainSpans.length ? rainSpans[0].startHour : null;
  /** Identity of the current bands, so a re-lookup upstream re-renders the charts. */
  $: rainKey = rainSpans.map((p) => `${p.startHour}-${p.endHour}`).join(',');

  /**
   * Hatched full-height bands over the wet hours.
   *
   * Traces rather than layout shapes because Plotly's layout shapes carry no
   * `fillpattern` — only traces can be hatched. Each band is therefore a closed
   * polygon pinned to `rainAxis`, a hidden 0–1 overlay axis, which keeps it
   * spanning the full plot height however the stress axis scales or the user
   * zooms. Emitted first in the trace list so they sit behind the data.
   */
  function rainTraces(): Data[] {
    return rainSpans.map((p, i) => {
      // A weather row at hour h describes the hour centered on that mark, so the
      // band reaches half an hour either side of the wet run.
      const x0 = p.startHour - 0.5;
      const x1 = p.endHour + 0.5;
      return {
        x: [x0, x0, x1, x1, x0],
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
      } as Data;
    });
  }

  /** The hidden overlay axis the rain bands are drawn against. */
  const rainAxis = {
    overlaying: 'y',
    range: [0, 1],
    fixedrange: true,
    visible: false,
    showgrid: false,
    zeroline: false
  };

  /** Layout fragment adding that axis, only when there are bands to hold. */
  $: rainLayout = rainSpans.length ? { yaxis2: rainAxis } : {};

  async function renderCharts() {
    if (!browser || !Plotly || !$stressResults) return;
    // Claim the render up front: the awaits below would otherwise let the
    // reactive guard fire again on the same stale trackers.
    lastRenderedSys = sys;
    lastRenderedRain = rainKey;
    const elastic = $stressResults.hourlyResults;
    const creep = $stressResults.creepResults;
    const hours = elastic.map((r) => r.hour); // hours after placement
    const sMap = strengthByHour();

    // ── Chart 1: stress development & cracking risk ──────────────────────
    if (chartStress) {
      const elasticTotals = elastic.map((r) => toStress(r.totalStress));
      const creepTotals = creep.map((r) => toStress(r.creepTotalStress));
      const creepPeaks = creep.map((r) => toStress(r.creepMaxTensile));
      const strengthVals = hours.map((h) => sMap.get(h));
      const hasStrength = strengthVals.some((v) => typeof v === 'number' && v > 0);
      const strengthDisplay = strengthVals.map((v) => (typeof v === 'number' ? toStress(v) : null));

      // The creep curves and the strength they are judged against are what this
      // chart exists to compare; the elastic total defers to them.
      elasticStressHidden = swampsAxis(elasticTotals, [
        ...creepTotals,
        ...creepPeaks,
        ...(hasStrength ? strengthDisplay : [])
      ]);

      const traces: Data[] = [
        ...rainTraces(),
        {
          x: hours,
          y: elasticTotals,
          name: 'Elastic total',
          mode: 'lines',
          visible: elasticStressHidden ? 'legendonly' : true,
          line: { color: '#9ca3af', dash: 'dot', width: 1.5 }
        } as Data,
        {
          x: hours,
          y: creepTotals,
          name: 'Creep total',
          mode: 'lines',
          line: { color: '#2563eb', width: 2 }
        } as Data,
        {
          x: hours,
          y: creepPeaks,
          name: 'Creep stress, governing face',
          mode: 'lines',
          line: { color: '#dc2626', width: 2 }
        } as Data
      ];
      if (hasStrength) {
        traces.push({
          x: hours,
          y: strengthDisplay,
          name: 'Tensile strength (maturity)',
          mode: 'lines',
          line: { color: '#16a34a', dash: 'dash', width: 2 }
        } as Data);
      }
      const { shapes, annotations } = eventShapes();
      await Plotly.react(
        chartStress,
        traces,
        {
          ...baseLayout,
          title: { text: 'Stress Development & Cracking Risk', font: { size: 15 } },
          xaxis: { title: { text: 'Hours after placement' } },
          yaxis: { title: { text: `Stress (${stressUnit}, tension +)` }, zeroline: true },
          ...rainLayout,
          shapes,
          annotations
        } as Partial<Layout>,
        cfg
      );
    }

    // ── Chart 2: top vs bottom fiber (creep-adjusted) ────────────────────
    if (chartFibre) {
      await Plotly.react(
        chartFibre,
        [
          ...rainTraces(),
          {
            x: hours,
            y: creep.map((r) => toStress(r.creepStressTop)),
            name: 'Top fiber',
            mode: 'lines',
            line: { color: '#ea580c', width: 2 }
          } as Data,
          {
            x: hours,
            y: creep.map((r) => toStress(r.creepStressBottom)),
            name: 'Bottom fiber',
            mode: 'lines',
            line: { color: '#0891b2', width: 2 }
          } as Data
        ],
        {
          ...baseLayout,
          title: { text: 'Creep-Adjusted Extreme-Fiber Stress', font: { size: 15 } },
          xaxis: { title: { text: 'Hours after placement' } },
          yaxis: { title: { text: `Stress (${stressUnit}, tension +)` }, zeroline: true },
          ...rainLayout,
          ...eventShapes()
        } as Partial<Layout>,
        cfg
      );
    }

    // ── Chart 3: stress intensity factor ─────────────────────────────────
    if (chartKI) {
      const elasticKI = elastic.map((r) => toKI(r.stressIntensityKI));
      const creepKI = creep.map((r) => toKI(r.creepKI));
      elasticKIHidden = swampsAxis(elasticKI, creepKI);

      await Plotly.react(
        chartKI,
        [
          ...rainTraces(),
          {
            x: hours,
            y: elasticKI,
            name: 'Elastic Kᵢ',
            mode: 'lines',
            visible: elasticKIHidden ? 'legendonly' : true,
            line: { color: '#9ca3af', dash: 'dot', width: 1.5 }
          } as Data,
          {
            x: hours,
            y: creepKI,
            name: 'Creep Kᵢ',
            mode: 'lines',
            line: { color: '#7c3aed', width: 2 }
          } as Data,
          ...(creep.some((r) => r.fractureToughness > 0)
            ? [
                {
                  x: hours,
                  y: creep.map((r) => (r.fractureToughness > 0 ? toKI(r.fractureToughness) : null)),
                  name: 'Fracture toughness K_IC',
                  mode: 'lines',
                  line: { color: '#059669', dash: 'dash', width: 1.5 }
                } as Data
              ]
            : [])
        ],
        {
          ...baseLayout,
          title: { text: 'Mode-I Stress Intensity Factor', font: { size: 15 } },
          xaxis: { title: { text: 'Hours after placement' } },
          yaxis: { title: { text: `Kᵢ (${kiUnit})` }, zeroline: true },
          ...rainLayout,
          ...eventShapes()
        } as Partial<Layout>,
        cfg
      );
    }
  }

  // Re-render only when something the charts depend on actually changes;
  // runAnalysis() owns the post-run render (it awaits tick() so the chart divs
  // are bound first). Keying on the values avoids a redundant second
  // Plotly.react pass on every run. The rain key is in here because the user can
  // re-run the Environment lookup — switching to or from the live forecast —
  // after the analysis, which changes the bands without changing the results.
  let lastRenderedSys = sys;
  let lastRenderedRain = '';
  $: if (plotlyReady && hasRun && (sys !== lastRenderedSys || rainKey !== lastRenderedRain)) {
    renderCharts();
  }

  onMount(async () => {
    if (!browser) return;
    const mod = await import('plotly.js-dist-min');
    Plotly = (mod as any).default ?? mod;
    plotlyReady = true;
    if (hasRun && $stressResults) await renderCharts();
  });

  // ── Table + CSV ──────────────────────────────────────────────────────────
  function fmt(n: number, dp = 1): string {
    if (!Number.isFinite(n)) return '—';
    if (n === 0) return '0';
    const abs = Math.abs(n);
    if (abs >= 1e5 || abs < 1e-3) return n.toExponential(2);
    return n.toFixed(dp);
  }

  function downloadCsv() {
    if (!$stressResults) return;
    const rows = $stressResults.hourlyResults.map((r, i) => {
      const c = $stressResults!.creepResults[i];
      return [
        r.hour,
        r.elasticModulus.toFixed(0),
        (toDeltaT(r.pseudoUniformTemp)).toFixed(3),
        (toDeltaT(r.pseudoGradientTemp)).toFixed(3),
        toStress(r.totalStress).toFixed(3),
        toStress(c.creepTotalStress).toFixed(3),
        toStress(c.creepStressTop).toFixed(3),
        toStress(c.creepStressBottom).toFixed(3),
        toStress(c.creepMaxTensile).toFixed(3),
        c.tensileStrength > 0 ? toStress(c.tensileStrength).toFixed(3) : '',
        c.tensileStrength > 0 ? c.demandCapacityRatio.toFixed(3) : '',
        r.regime,
        toKI(r.stressIntensityKI).toFixed(4),
        toKI(c.creepKI).toFixed(4),
        c.fractureToughness > 0 ? toKI(c.fractureToughness).toFixed(4) : ''
      ].join(',');
    });
    const header = [
      'hours_after_placement',
      'E_psi',
      `pseudoUniformDT_${tUnit}`,
      `pseudoGradientDT_${tUnit}`,
      `elasticTotal_${stressUnit}`,
      `creepTotal_${stressUnit}`,
      `creepTop_${stressUnit}`,
      `creepBottom_${stressUnit}`,
      `creepMaxTensile_${stressUnit}`,
      `tensileStrength_${stressUnit}`,
      'demandCapacityRatio',
      'regime',
      `elasticKI_${kiUnit}`,
      `creepKI_${kiUnit}`,
      `fractureToughnessKIC_${kiUnit}`
    ].join(',');
    const blob = new Blob([header + '\n' + rows.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'stress-creep-results.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  // Peak creep tensile demand summary
  $: peak = (() => {
    if (!$stressResults) return null;
    let best = -Infinity;
    let hr = 0;
    for (const c of $stressResults.creepResults) {
      if (c.creepMaxTensile > best) {
        best = c.creepMaxTensile;
        hr = c.hour;
      }
    }
    return Number.isFinite(best) ? { value: best, hour: hr } : null;
  })();

  // ── Saw-cut timing verdict ─────────────────────────────────────────────
  $: cracking = $stressResults?.cracking ?? null;
  $: lastHour = $stressResults?.hourlyResults?.at(-1)?.hour ?? null;
  const riskLabel: Record<SawCutRisk, string> = { low: 'Low', moderate: 'Moderate', high: 'High' };
  const riskClass: Record<SawCutRisk, string> = {
    low: 'bg-green-600 text-white',
    moderate: 'bg-amber-400 text-amber-950',
    high: 'bg-red-600 text-white'
  };
  // Regime label for the hourly table.
  const regimeLabel: Record<string, string> = {
    continuous: 'continuous',
    jointed: 'saw-cut, intact',
    activated: 'joint working',
    cracked: 'CRACKED'
  };
</script>

<div class="space-y-4">
  <div>
    <h2 class="text-xl font-bold">Early-Age Stress &amp; Creep Analysis</h2>
    <p class="mt-1 text-sm text-gray-600">
      Beam-on-Winkler-foundation thermal-stress model with a rate-type creep relaxation
      (Riesz transformation). Elastic modulus develops as E(t) = E<sub>mature</sub> ·
      α(t)/α<sub>u</sub> from the maturity model; uniform and gradient temperature changes
      come from the illitherm thermal model (measured relative to the set-time, stress-free
      state). Tensile demand is compared against the maturity-based strength gain.
    </p>
    <div class="mt-2"><WeatherSourceBadge /></div>
  </div>

  <!-- Prerequisite warnings -->
  {#if missingInputs.length}
    <div class="rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
      <p class="mb-1 font-medium">Complete these steps before running the analysis:</p>
      <ul class="list-disc space-y-0.5 pl-4">
        {#each missingInputs as msg}
          <li>{msg}</li>
        {/each}
      </ul>
    </div>
  {/if}

  <!-- Parameters -->
  <div class="rounded-lg border bg-white p-4 shadow-sm">
    <h3 class="mb-1 text-lg font-semibold">Analysis Parameters</h3>
    <p class="mb-3 text-xs text-gray-500">
      Slab thickness ({fmt(($slabLayout.thickness as number) || 0, 2)} in)
      and joint spacing ({fmt(($slabLayout.jointSpacing as number) || 0, 1)} ft) are taken from the
      Slab Layout tab.
      {#if sawCutHourIndex !== undefined}
        The slab is modeled as continuous (infinite, fully restrained) until the saw-cut at
        <strong>{when(sawCutHourIndex)}</strong>, then jointed —
        joint spacing only affects the result once the joint exists. If the creep-adjusted tensile
        demand reaches the maturity-based tensile strength first, the slab cracks naturally at that
        hour and is analyzed as a cracked (finite) panel from then on.
      {:else}
        Set the saw-cut time (Slab Layout) to model the continuous-until-cut behavior; otherwise
        the joint is treated as active throughout.
      {/if}
      All times on this tab are hours after the placement start time on the Project Info tab.
    </p>
    <h4 class="mb-2 text-sm font-semibold text-gray-700">Project inputs — set these for your project</h4>
    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <label class="flex flex-col gap-1 text-sm">
        <span class="font-medium">Final set time (hr after placement)<FieldHelp key="setHour" note={describeRange('setHour')} /></span>
        <input type="number" step="1" class="rounded-lg border p-2"
          class:border-red-500={!!paramErrors.setHour}
          bind:value={setHour} on:input={() => (userTouchedSetHour = true)} />
        {#if paramErrors.setHour}<span class="text-xs text-red-700">{paramErrors.setHour}</span>{/if}
        <span class="text-xs text-gray-500">
          Enter <strong>final</strong> set (ASTM C403), not initial set. The slab is taken as
          stress-free at this hour: stress, creep and tensile strength are counted from it.
        </span>
        {#if userTouchedSetHour && setHour !== smartSetHour}
          <span class="text-xs text-amber-700">
            User-entered. The default for this mix is {smartSetHour} h.
            <button type="button" class="text-blue-600 underline"
              on:click={() => { userTouchedSetHour = false; setHour = smartSetHour; }}>Reset to default</button>
          </span>
        {:else}
          <span class="text-xs text-gray-500">
            Default, filled in automatically from the cement type and SCM (Materials tab) and the
            concrete temperature at placement{typeof $projectInfo.deliveryTempF === 'number'
              ? ''
              : ` (not yet entered; ${SET_TIME_FALLBACK_F} °F assumed)`}. Replace it with a measured
            or supplier value if you have one.
          </span>
        {/if}
      </label>
      <label class="flex flex-col gap-1 text-sm">
        <span class="font-medium">CTE α ({cteUnit})<FieldHelp key="cote" note={describeRange('coteMicroPerF', fmtCte)} /></span>
        <input type="number" step="0.1" class="rounded-lg border p-2"
          class:border-red-500={!!paramErrors.cote}
          value={cteDisplay}
          on:change={onCteChange} />
        {#if paramErrors.cote}<span class="text-xs text-red-700">{paramErrors.cote}</span>{/if}
        <span class="text-xs text-gray-500">
          Enter the number in front of ×10⁻⁶, e.g. 5.5 for {sys === 'us' ? '5.5 × 10⁻⁶ /°F' : '5.5 × 10⁻⁶ /°C'}.
          Scientific notation (5.5e-6) is also accepted. Default
          {sys === 'us' ? '5.5 ×10⁻⁶ /°F' : '9.9 ×10⁻⁶ /°C'}.
        </span>
      </label>
      <div class="flex flex-col gap-1 text-sm">
        <label class="flex flex-col gap-1">
          <span class="font-medium">Subgrade support input<FieldHelp key="subgradeInput" /></span>
          <select class="rounded-lg border p-2"
            value={$stressParams.subgradeInput}
            on:change={(e) => updateStressParams({ subgradeInput: (e.currentTarget as HTMLSelectElement).value as SubgradeInputMode })}>
            <option value="k">Modulus of subgrade reaction, k</option>
            <option value="mr">Resilient modulus, MR</option>
            <option value="cbr">California Bearing Ratio, CBR</option>
          </select>
        </label>
        {#if $stressParams.subgradeInput === 'k'}
          <label class="flex flex-col gap-1">
            <span class="font-medium">Subgrade k ({kUnit})<FieldHelp key="kValue" note={describeRange('kValue', fmtK)} /></span>
            <input type="number" step={sys === 'us' ? 10 : 1} class="rounded-lg border p-2"
              class:border-red-500={!!paramErrors.kValue}
              value={kDisplay}
              on:change={onKChange} />
          </label>
          {#if paramErrors.kValue}<span class="text-xs text-red-700">{paramErrors.kValue}</span>{/if}
          <select class="rounded-lg border p-1.5 text-xs text-gray-700" aria-label="Pick a typical k-value"
            on:change={onKPreset}>
            <option value="">Or pick a typical value…</option>
            {#each K_VALUE_PRESETS.filter((p) => p.inScope) as preset}
              <option value={preset.id}>{preset.label}: {kPresetShown(preset.mpaPerM)}</option>
            {/each}
          </select>
          <span class="text-xs text-gray-500">
            Default {sys === 'us' ? '200 psi/in' : `${(200 * PCI_TO_MPA_PER_M).toFixed(1)} MPa/m`}.
            Use a geotechnical value when one exists.
          </span>
        {:else if $stressParams.subgradeInput === 'mr'}
          <label class="flex flex-col gap-1">
            <span class="font-medium">Subgrade M<sub>R</sub> ({mrUnit})<FieldHelp key="subgradeMrPsi" note={describeRange('subgradeMrPsi', fmtStress)} /></span>
            <input type="number" step={sys === 'us' ? 500 : 1} class="rounded-lg border p-2"
              class:border-red-500={!!paramErrors.subgradeMrPsi}
              value={mrDisplay}
              on:change={onMrChange} />
          </label>
          {#if paramErrors.subgradeMrPsi}<span class="text-xs text-red-700">{paramErrors.subgradeMrPsi}</span>{/if}
          <span class="text-xs text-gray-500">
            k = M<sub>R</sub> / 19.4 = <strong>{effectiveKShown}</strong> (AASHTO 1993, static k, no base layer)
          </span>
        {:else}
          <label class="flex flex-col gap-1">
            <span class="font-medium">Subgrade CBR (%)<FieldHelp key="subgradeCbr" note={describeRange('subgradeCbr')} /></span>
            <input type="number" step="0.5" class="rounded-lg border p-2"
              class:border-red-500={!!paramErrors.subgradeCbr}
              value={$stressParams.subgradeCbr}
              on:change={onCbrChange} />
          </label>
          {#if paramErrors.subgradeCbr}<span class="text-xs text-red-700">{paramErrors.subgradeCbr}</span>{/if}
          <span class="text-xs text-gray-500">
            M<sub>R</sub> = 1500 × CBR = {derivedMrShown}; k = M<sub>R</sub> / 19.4 =
            <strong>{effectiveKShown}</strong> (AASHTO 1993, static k, no base layer)
          </span>
          {#if $stressParams.subgradeCbr > AASHTO_CBR_LIMIT}
            <span class="text-xs text-amber-700">
              The 1500 × CBR correlation is intended for fine-grained soils with soaked CBR ≤ {AASHTO_CBR_LIMIT};
              above that it can overestimate M<sub>R</sub>. Consider entering M<sub>R</sub> or k directly.
            </span>
          {/if}
        {/if}
      </div>
      <label class="flex flex-col gap-1 text-sm">
        <span class="font-medium">Saw-cut depth ratio α = a/h<FieldHelp key="sawcutNormalized" note={describeRange('sawcutNormalized')} /></span>
        <input type="number" step="0.01" class="rounded-lg border p-2"
          class:border-red-500={!!paramErrors.sawcutNormalized}
          placeholder="e.g., 0.25 or 0.33"
          value={$stressParams.sawcutNormalized}
          on:change={(e) => {
            const v = (e.currentTarget as HTMLInputElement).value;
            updateStressParams({ sawcutNormalized: v === '' ? '' : +v });
          }} />
        {#if paramErrors.sawcutNormalized}<span class="text-xs text-red-700">{paramErrors.sawcutNormalized}</span>{/if}
        <span class="text-xs text-gray-500">
          The cut depth <em>a</em> as a fraction of slab thickness <em>h</em> (a decimal, not a
          length). Typical values: 0.25 (cut to one-quarter depth, D/4, common for conventional
          saws) and 0.33 (D/3, often specified on stabilized bases or for longitudinal joints).
          Leave blank for a free joint with no cut.
        </span>
        {#if typeof $stressParams.sawcutNormalized === 'number' && $stressParams.sawcutNormalized > 0 && typeof $slabLayout.thickness === 'number' && $slabLayout.thickness > 0}
          {@const cutIn = $stressParams.sawcutNormalized * $slabLayout.thickness}
          <span class="text-xs text-gray-700">
            = {sys === 'us' ? `${cutIn.toFixed(2)} in` : `${(cutIn * 25.4).toFixed(0)} mm`} cut in
            a {sys === 'us' ? `${$slabLayout.thickness.toFixed(1)} in` : `${($slabLayout.thickness * 25.4).toFixed(0)} mm`}
            slab.
          </span>
        {/if}
      </label>
    </div>

    <!-- Advanced: engineering inputs field users should not normally change -->
    <details class="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-3" bind:open={advancedOpen}>
      <summary class="cursor-pointer text-sm font-semibold text-gray-700">
        Advanced inputs — leave at default unless you have test data
        {#if advancedChanged}
          <span class="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-800">
            {advancedChanged} changed from default
          </span>
        {/if}
      </summary>
      <p class="mt-2 text-xs text-gray-600">
        These describe the concrete and the model rather than the project, and are rarely known in
        the field. The defaults are reasonable for a typical paving mix on an unbound granular base.
        {#if advancedChanged}
          <button type="button" class="ml-1 text-blue-600 underline" on:click={resetAdvanced}>
            Reset all advanced inputs to defaults
          </button>
        {/if}
      </p>
      <div class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label class="flex flex-col gap-1 text-sm">
          <span class="font-medium">Mature modulus E (psi)<FieldHelp key="matureModulusPsi" note={describeRange('matureModulusPsi')} /></span>
          <input type="number" step="100000" class="rounded-lg border p-2"
            class:border-red-500={!!paramErrors.matureModulusPsi}
            value={$stressParams.matureModulusPsi}
            on:change={(e) => updateStressParams({ matureModulusPsi: +(e.currentTarget as HTMLInputElement).value })} />
          {#if paramErrors.matureModulusPsi}<span class="text-xs text-red-700">{paramErrors.matureModulusPsi}</span>{/if}
          <span class="text-xs text-gray-500">Default {DEFAULT_STRESS_PARAMS.matureModulusPsi.toLocaleString()} psi</span>
        </label>
        <label class="flex flex-col gap-1 text-sm">
          <span class="font-medium">Poisson's ratio ν<FieldHelp key="poissonRatio" note={describeRange('poissonRatio')} /></span>
          <input type="number" step="0.01" class="rounded-lg border p-2"
            class:border-red-500={!!paramErrors.poissonRatio}
            value={$stressParams.poissonRatio}
            on:change={(e) => updateStressParams({ poissonRatio: +(e.currentTarget as HTMLInputElement).value })} />
          {#if paramErrors.poissonRatio}<span class="text-xs text-red-700">{paramErrors.poissonRatio}</span>{/if}
          <span class="text-xs text-gray-500">Default {DEFAULT_STRESS_PARAMS.poissonRatio}</span>
        </label>
        <label class="flex flex-col gap-1 text-sm">
          <span class="font-medium">Friction coefficient μ<FieldHelp key="frictionCoefficient" note={describeRange('frictionCoefficient')} /></span>
          <input type="number" step="0.1" class="rounded-lg border p-2"
            class:border-red-500={!!paramErrors.frictionCoefficient}
            value={$stressParams.frictionCoefficient}
            on:change={(e) => updateStressParams({ frictionCoefficient: +(e.currentTarget as HTMLInputElement).value })} />
          {#if paramErrors.frictionCoefficient}<span class="text-xs text-red-700">{paramErrors.frictionCoefficient}</span>{/if}
          <span class="text-xs text-gray-500">
            Default {DEFAULT_STRESS_PARAMS.frictionCoefficient} (unstabilized granular subbase). The tool
            assumes an unbound granular base and converts μ to a restraint stiffness from the slab
            weight.
          </span>
        </label>
        <label class="flex flex-col gap-1 text-sm">
          <span class="font-medium">Creep coefficient a₁<FieldHelp key="creepA1" note={describeRange('creepA1')} /></span>
          <input type="number" step="0.1" class="rounded-lg border p-2"
            class:border-red-500={!!paramErrors.creepA1}
            value={$stressParams.creepA1}
            on:change={(e) => updateStressParams({ creepA1: +(e.currentTarget as HTMLInputElement).value })} />
          {#if paramErrors.creepA1}<span class="text-xs text-red-700">{paramErrors.creepA1}</span>{/if}
          <span class="text-xs text-gray-500">Default {DEFAULT_STRESS_PARAMS.creepA1}</span>
        </label>
        <label class="flex flex-col gap-1 text-sm">
          <span class="font-medium">Creep model<FieldHelp key="creepModel" /></span>
          <select class="rounded-lg border p-2"
            value={$stressParams.creepModel}
            on:change={(e) => updateStressParams({ creepModel: (e.currentTarget as HTMLSelectElement).value as CreepModel })}>
            <option value="hydration">Hydration E(t) — consistent (default)</option>
            <option value="cebFip">CEB-FIP / EC2 β_cc(t)</option>
            <option value="aemm">Age-adjusted EMM (χ)</option>
          </select>
          <span class="text-xs text-gray-500">How the bounded aging modulus feeds the creep compliance</span>
        </label>
        {#if $stressParams.creepModel === 'cebFip'}
          <label class="flex flex-col gap-1 text-sm">
            <span class="font-medium">Cement type (s)<FieldHelp key="cebFipS" /></span>
            <select class="rounded-lg border p-2"
              value={$stressParams.cebFipS}
              on:change={(e) => updateStressParams({ cebFipS: +(e.currentTarget as HTMLSelectElement).value })}>
              <option value={0.2}>Rapid-hardening (s = 0.20)</option>
              <option value={0.25}>Normal (s = 0.25)</option>
              <option value={0.38}>Slow-hardening (s = 0.38)</option>
            </select>
            <span class="text-xs text-gray-500">β<sub>cc</sub>(t) = exp[s·(1 − √(28/t))]</span>
          </label>
        {/if}
        {#if $stressParams.creepModel === 'aemm'}
          <label class="flex flex-col gap-1 text-sm">
            <span class="font-medium">Aging coefficient χ<FieldHelp key="agingCoefficient" note={describeRange('agingCoefficient')} /></span>
            <input type="number" step="0.05" class="rounded-lg border p-2"
              class:border-red-500={!!paramErrors.agingCoefficient}
              value={$stressParams.agingCoefficient}
              on:change={(e) => updateStressParams({ agingCoefficient: +(e.currentTarget as HTMLInputElement).value })} />
            {#if paramErrors.agingCoefficient}<span class="text-xs text-red-700">{paramErrors.agingCoefficient}</span>{/if}
            <span class="text-xs text-gray-500">Trost/Bažant; 0.8 typical (χ = 1 → standard EMM)</span>
          </label>
        {/if}
      </div>
    </details>

    <!-- Typical values reference (TAC comments 60–65) -->
    <details class="mt-3 rounded-lg border border-blue-200 bg-blue-50/40 p-3">
      <summary class="cursor-pointer text-sm font-semibold text-gray-700">
        Typical values reference
      </summary>
      <div class="mt-3 space-y-4 text-xs text-gray-700">
        <div>
          <p class="mb-1 font-semibold">Recommended ranges (US customary units)</p>
          <table class="min-w-full border text-left">
            <thead class="bg-gray-100">
              <tr>
                <th class="border px-2 py-1">Input</th>
                <th class="border px-2 py-1">Default</th>
                <th class="border px-2 py-1">Typical</th>
                <th class="border px-2 py-1">Allowed (hard limit)</th>
              </tr>
            </thead>
            <tbody>
              <tr><td class="border px-2 py-1">CTE</td><td class="border px-2 py-1">5.5 ×10⁻⁶ /°F</td><td class="border px-2 py-1">4.1–7.3 ×10⁻⁶ /°F; lower for limestone, higher for siliceous aggregate</td><td class="border px-2 py-1">{describeRange('coteMicroPerF')}</td></tr>
              <tr><td class="border px-2 py-1">Subgrade k</td><td class="border px-2 py-1">200 psi/in</td><td class="border px-2 py-1">≈ 89 (clay) to ≈ 145 (sand-gravel subbase) psi/in</td><td class="border px-2 py-1">{describeRange('kValue')}</td></tr>
              <tr><td class="border px-2 py-1">Subgrade CBR</td><td class="border px-2 py-1">3 %</td><td class="border px-2 py-1">2–8 clays; 70–90 crushed stone</td><td class="border px-2 py-1">{describeRange('subgradeCbr')}</td></tr>
              <tr><td class="border px-2 py-1">Saw-cut depth a/h</td><td class="border px-2 py-1">0.25</td><td class="border px-2 py-1">0.25–0.33</td><td class="border px-2 py-1">{describeRange('sawcutNormalized')}</td></tr>
              <tr><td class="border px-2 py-1">Mature modulus E</td><td class="border px-2 py-1">4,500,000 psi</td><td class="border px-2 py-1">≈ 3.1–4.4 million psi (ACI 318, f′c 3,000–6,000 psi)</td><td class="border px-2 py-1">{describeRange('matureModulusPsi')}</td></tr>
              <tr><td class="border px-2 py-1">Poisson's ratio</td><td class="border px-2 py-1">0.15</td><td class="border px-2 py-1">0.15–0.20</td><td class="border px-2 py-1">{describeRange('poissonRatio')}</td></tr>
              <tr><td class="border px-2 py-1">Friction</td><td class="border px-2 py-1">1.5</td><td class="border px-2 py-1">1.5 for unstabilized granular subbase (table below)</td><td class="border px-2 py-1">{describeRange('frictionCoefficient')}</td></tr>
              <tr><td class="border px-2 py-1">Creep a₁</td><td class="border px-2 py-1">1</td><td class="border px-2 py-1">Leave at default</td><td class="border px-2 py-1">{describeRange('creepA1')}</td></tr>
              <tr><td class="border px-2 py-1">Aging coefficient χ</td><td class="border px-2 py-1">0.8</td><td class="border px-2 py-1">0.6–0.9</td><td class="border px-2 py-1">{describeRange('agingCoefficient')}</td></tr>
            </tbody>
          </table>
          <p class="mt-1 text-gray-500">
            Regional values (aggregate sources, soils) can differ: prefer project test data or the
            agency's published values where they exist.
          </p>
        </div>

        <div>
          <p class="mb-1 font-semibold">Subgrade k by support type</p>
          <table class="border text-left">
            <thead class="bg-gray-100"><tr><th class="border px-2 py-1">Support</th><th class="border px-2 py-1">k</th></tr></thead>
            <tbody>
              {#each K_VALUE_PRESETS as preset}
                <tr>
                  <td class="border px-2 py-1">{preset.label}{preset.inScope ? '' : ' (stabilized; outside tool scope)'}</td>
                  <td class="border px-2 py-1">{presetKPci(preset.mpaPerM)} psi/in ({preset.mpaPerM} MPa/m)</td>
                </tr>
              {/each}
            </tbody>
          </table>
          <p class="mt-1 text-gray-500">{K_VALUE_REFERENCE}</p>
        </div>

        <div>
          <p class="mb-1 font-semibold">Coefficient of thermal expansion of concrete constituents</p>
          <table class="border text-left">
            <thead class="bg-gray-100"><tr><th class="border px-2 py-1">Component</th><th class="border px-2 py-1">×10⁻⁶ /°F</th><th class="border px-2 py-1">×10⁻⁶ /°C</th></tr></thead>
            <tbody>
              {#each CTE_COMPONENT_TABLE as row}
                <tr><td class="border px-2 py-1">{row.component}</td><td class="border px-2 py-1">{row.perF}</td><td class="border px-2 py-1">{row.perC}</td></tr>
              {/each}
            </tbody>
          </table>
          <p class="mt-1 text-gray-500">
            Rock rows are the aggregate itself, not concrete. Coarse aggregate is most of the
            concrete volume, so it governs the concrete CTE, which falls between the aggregate and
            the cement paste. {CTE_REFERENCE}
          </p>
        </div>

        <div>
          <p class="mb-1 font-semibold">Coefficient of friction by subbase type</p>
          <table class="border text-left">
            <thead class="bg-gray-100"><tr><th class="border px-2 py-1">Subbase</th><th class="border px-2 py-1">Coefficient of friction</th></tr></thead>
            <tbody>
              {#each FRICTION_REFERENCE_TABLE as row}
                <tr><td class="border px-2 py-1">{row.subbase}</td><td class="border px-2 py-1">{row.coefficient.toFixed(1)}</td></tr>
              {/each}
            </tbody>
          </table>
          <p class="mt-1 text-gray-500">
            {FRICTION_REFERENCE} The tool currently models an unbound granular base only, so leave
            the friction at its default. Stabilized subbases are listed for reference.
          </p>
        </div>

        <div>
          <p class="mb-1 font-semibold">Bond breakers on stabilized subbases</p>
          <table class="border text-left">
            <thead class="bg-gray-100"><tr><th class="border px-2 py-1">Material</th><th class="border px-2 py-1">Comments</th></tr></thead>
            <tbody>
              {#each BOND_BREAKER_TABLE as row}
                <tr><td class="border px-2 py-1">{row.material}</td><td class="border px-2 py-1">{row.comment}</td></tr>
              {/each}
            </tbody>
          </table>
          <p class="mt-1 text-gray-500">
            {BOND_BREAKER_REFERENCE} The reference gives no friction values for a bond breaker, and
            stabilized bases are outside the current scope of the tool.
          </p>
        </div>
      </div>
    </details>

    <p class="mt-3 text-xs text-gray-500">
      α<sub>u</sub> = {fmt(alphaUltimate(), 3)}
      {#if $hydrationModelResults['schindler-folliard']}
        (from Schindler-Folliard model){:else}(literature/asymptote fallback){/if}
    </p>
  </div>

  <!-- Run -->
  <div class="flex items-center gap-3">
    <button
      class="rounded-lg bg-blue-600 px-5 py-2 text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-gray-400"
      on:click={runAnalysis}
      disabled={isRunning || !!missingInputs.length || !!limitErrors.length}>
      {#if isRunning}Running…{:else}Run Stress &amp; Creep Analysis{/if}
    </button>
    {#if runError}<span class="text-sm text-red-600">{runError}</span>{/if}
  </div>

  {#if limitErrors.length}
    <div class="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
      <p class="mb-1 font-medium">Correct these inputs before running the analysis:</p>
      <ul class="list-disc space-y-0.5 pl-4">
        {#each limitErrors as msg}<li>{msg}</li>{/each}
      </ul>
    </div>
  {/if}

  {#if issues.length}
    <div class="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
      <p class="mb-1 font-medium">Input issues:</p>
      <ul class="list-disc space-y-0.5 pl-4">
        {#each issues as i}<li>{i}</li>{/each}
      </ul>
    </div>
  {/if}

  {#if hasRun && $stressResults}
    {#if notes.length || $stressResults.warnings.length}
      <div class="rounded border border-sky-200 bg-sky-50 p-3 text-xs text-sky-800">
        {#each notes as n}<p>• {n}</p>{/each}
        {#each $stressResults.warnings.slice(0, 5) as w}<p>• {w}</p>{/each}
        {#if $stressResults.warnings.length > 5}
          <p>• …and {$stressResults.warnings.length - 5} more diagnostic message(s).</p>
        {/if}
      </div>
    {/if}

    <!-- Rainfall caveat: the thermal model this analysis rests on has no
         rainfall term, so results are not trustworthy once precipitation
         begins. Stated before the numbers, not after them. -->
    {#if rainSpans.length}
      <div class="rounded-lg border-2 border-sky-400 bg-sky-50 p-4 text-sm text-sky-900">
        <p class="font-semibold">
          Rain is forecast from {rainStartHour !== null ? when(rainStartHour) : ''} — results are
          not reliable from that hour onward.
        </p>
        <p class="mt-1">
          The thermal model has no rainfall term: it cannot reproduce evaporative cooling from a
          wetted surface, the latent-heat sink of standing water, or the loss of incoming solar
          radiation under a rain shaft. The slab temperatures every stress, creep and cracking
          result below is derived from will therefore diverge from the real slab once rain starts,
          and because the model integrates forward that error persists through the remaining hours —
          not only the wet ones.
        </p>
        <p class="mt-1">
          {rainHourCount(rainSpans)} forecast hour{rainHourCount(rainSpans) === 1 ? '' : 's'}
          {rainHourCount(rainSpans) === 1 ? 'is' : 'are'} wet, in
          {rainSpans.length} period{rainSpans.length === 1 ? '' : 's'}:
          {rainSpanLabel(rainSpans)}. These are hatched on the charts below. Treat the saw-cut verdict as
          indicative only, and re-run once the forecast is dry or the weather has passed.
        </p>
      </div>
    {/if}

    <!-- Plastic-shrinkage screening (ACI 305R). Not part of this model, which
         carries no moisture term; surfaced here because it is a cracking risk
         the hourly verdict below cannot see. Full table on the Environment tab. -->
    {#if $evaporationAssessment?.cautionHours.length}
      {@const ev = $evaporationAssessment}
      {@const evUs = $unitSystem === 'us'}
      {@const evFmt = (kg: number) =>
        evUs ? `${(kg * KG_M2_H_TO_LB_FT2_H).toFixed(3)} lb/ft²/h` : `${kg.toFixed(2)} kg/m²/h`}
      <div
        class="rounded-lg border-2 p-4 text-sm {ev.highHours.length
          ? 'border-red-300 bg-red-50 text-red-900'
          : 'border-amber-300 bg-amber-50 text-amber-900'}">
        <p class="font-semibold">
          Plastic-shrinkage risk: evaporation peaks at {evFmt(ev.peakRateKg ?? 0)}
          ({ev.peakHour !== null ? when(ev.peakHour) : '—'}).
        </p>
        <p class="mt-1">
          {#if ev.highHours.length}
            At or above the ACI 305R limit of {evFmt(EVAP_LIMIT_KG)} in
            {hourSpanLabel(ev.highHours)}.
          {:else}
            At or above {evFmt(EVAP_CAUTION_KG)} (the threshold for low-bleed mixes) in
            {hourSpanLabel(ev.cautionHours)}.
          {/if}
          This analysis models thermal stress only. It does not capture plastic-shrinkage cracking,
          which forms before the stresses below develop. Concrete temperature is taken as the
          concrete temperature at placement. See the Environment tab for the hourly check.
        </p>
      </div>
    {/if}

    {#if peak}
      <div class="rounded-lg border bg-white p-4 shadow-sm">
        <p class="text-sm">
          Peak creep-adjusted tensile demand:
          <strong>{fmt(toStress(peak.value), 1)} {stressUnit}</strong>
          at <strong>{when(peak.hour)}</strong>.
        </p>
      </div>
    {/if}

    <!-- Saw-cut window: the latest time the joint can be cut, and how the
         planned cut compares (see $lib/models/stress/sawcut.ts). -->
    {#if $sawCutWindow}
      {@const w = $sawCutWindow}
      <div class="rounded-lg border-2 border-gray-300 bg-white p-4 shadow-sm">
        <div class="flex flex-wrap items-center gap-3">
          <h3 class="text-lg font-semibold">Saw-Cut Window</h3>
          {#if w.risk}
            <span class="rounded-full px-3 py-0.5 text-sm font-bold {riskClass[w.risk]}">
              Saw-cut timing risk: {riskLabel[w.risk]}
            </span>
          {/if}
        </div>
        <dl class="mt-3 grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
          <dt class="font-medium text-gray-600">Latest safe saw-cut</dt>
          <dd>
            {#if w.status === 'window' && w.latestSafeHour !== undefined}
              <strong>{when(w.latestSafeHour)}</strong>
            {:else if w.status === 'noCrackInWindow'}
              <strong>Not reached</strong> — no natural crack predicted through {when(w.lastHour)}
            {:else if w.status === 'noFeasibleWindow'}
              <strong class="text-red-700">None</strong> — the uncut slab cracks at final set
            {:else}
              <strong>Not available</strong> — no tensile-strength history
            {/if}
          </dd>
          <dt class="font-medium text-gray-600">Planned saw-cut</dt>
          <dd>{w.plannedHour !== undefined ? when(w.plannedHour) : 'Not set (Slab Layout tab)'}</dd>
          {#if w.marginHours !== undefined}
            <dt class="font-medium text-gray-600">Margin</dt>
            <dd class={w.marginHours < 0 ? 'font-semibold text-red-700' : ''}>
              {#if w.marginHours >= 0}
                Planned cut is {w.marginHours} h before the latest safe time
              {:else}
                Planned cut is {-w.marginHours} h after the latest safe time
              {/if}
            </dd>
          {/if}
          {#if w.uncutCrackHour !== undefined}
            <dt class="font-medium text-gray-600">Uncut slab cracks at</dt>
            <dd>{when(w.uncutCrackHour)}</dd>
          {/if}
          {#if cracking?.preCutPeakRatio !== undefined}
            <dt class="font-medium text-gray-600">Peak stress / strength before the cut</dt>
            <dd>{fmt(cracking.preCutPeakRatio * 100, 0)}%</dd>
          {/if}
        </dl>
        {#if w.status === 'noFeasibleWindow'}
          <p class="mt-2 text-sm text-red-800">
            No saw-cut time can precede the crack. Shorten the joint spacing, move the placement
            time, or reduce the early-age temperature drop.
          </p>
        {/if}
        <details class="mt-2 rounded border border-gray-200 bg-gray-50 p-2 text-xs text-gray-700">
          <summary class="cursor-pointer font-medium text-gray-800">How these are found</summary>
          <ul class="mt-1 list-disc space-y-1 pl-4">
            <li>
              The latest safe saw-cut is <strong>one hour before</strong> the hour the slab is
              predicted to crack if it is never cut. No other safety margin is applied: add your
              own to suit the project's risk tolerance.
            </li>
            <li>
              The <strong>earliest</strong> saw-cut time (when the concrete can be sawn without
              raveling) is not modeled. Judge it in the field.
            </li>
            <li>
              The risk rating compares the planned cut with the latest safe time:
              <strong>High</strong> if the cut is planned later than the latest safe time;
              <strong>Moderate</strong> if it is less than {w.lowRiskMinMarginHours} h earlier;
              <strong>Low</strong> if it is {w.lowRiskMinMarginHours} h or more earlier, or no
              natural crack is predicted within the {w.lastHour}-hour analysis window. It rates
              saw-cut timing only, not plastic-shrinkage or later cracking, which are reported
              separately.
            </li>
          </ul>
        </details>
      </div>
    {/if}

    <!-- Saw-cut timing verdict: does the cut happen before the slab breaks? -->
    {#if cracking}
      {#if cracking.verdict === 'crackedBeforeSawCut'}
        <div class="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900">
          <p class="font-semibold">
            Saw-cut too late — the slab cracks on its own at
            {cracking.naturalCrackHour !== undefined ? when(cracking.naturalCrackHour) : '—'}.
          </p>
          <p class="mt-1">
            The creep-adjusted tensile demand reached the concrete's tensile strength
            ({fmt(toStress(cracking.crackDemand ?? 0), 1)} vs
            {fmt(toStress(cracking.crackStrength ?? 0), 1)} {stressUnit}){#if cracking.sawCutHour !== undefined},
              <strong
                >{cracking.sawCutHour - (cracking.naturalCrackHour ?? 0)} h before the planned
                saw-cut at {when(cracking.sawCutHour)}</strong
              >{/if}. An uncontrolled transverse crack forms there: from that hour the slab is
            analyzed as a cracked, finite panel (axial restraint released, K<sub>ᵢ</sub> = 0), not as
            a continuous infinite slab. Saw-cut earlier, shorten the joint spacing, or reduce the
            early-age temperature drop.
          </p>
        </div>
      {:else if cracking.verdict === 'ok'}
        <div class="rounded-lg border border-green-300 bg-green-50 p-4 text-sm text-green-900">
          <p class="font-semibold">
            Saw-cut timing works — no natural cracking predicted before the saw-cut at
            {cracking.sawCutHour !== undefined ? when(cracking.sawCutHour) : '—'}.
          </p>
          <p class="mt-1">
            The slab reaches at most
            <strong>{fmt((cracking.preCutPeakRatio ?? 0) * 100, 0)}%</strong>
            of its tensile strength while still continuous (at
            {cracking.preCutPeakRatioHour !== undefined ? when(cracking.preCutPeakRatioHour) : '—'}),
            so the joint is cut before the concrete breaks on its own.
            {#if cracking.sawCutHour !== undefined && lastHour !== null && cracking.sawCutHour > lastHour}
              Note the saw-cut falls outside the {lastHour}-hour analysis window — no cracking
              occurs within the window analyzed.
            {/if}
          </p>
        </div>
      {:else if cracking.verdict === 'noStrengthData'}
        <div class="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <p class="font-semibold">Cracking check disabled — no tensile-strength history.</p>
          <p class="mt-1">
            Without a strength curve the slab is carried as a continuous (infinite) panel until the
            saw-cut no matter how high the stress climbs, so the saw-cut time cannot be assessed.
            Enter a compressive strength on the Materials tab (or a saw-cut depth for the K<sub
              >IC</sub
            >-based estimate) and re-run the maturity model.
          </p>
        </div>
      {:else}
        <div class="rounded-lg border border-sky-300 bg-sky-50 p-4 text-sm text-sky-900">
          <p class="font-semibold">No pre-cut window to assess.</p>
          <p class="mt-1">
            The joint is modeled as active for the whole window (no saw-cut time, or it falls at or
            before the set time), so there is no continuous phase in which the slab could crack
            naturally. Set the saw-cut time (Slab Layout) to test the saw-cut timing.
          </p>
        </div>
      {/if}
      {#if cracking.jointActivationHour !== undefined}
        <div class="rounded border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
          The saw-cut joint cracks through at {when(cracking.jointActivationHour)}: the
          creep-adjusted K<sub>ᵢ</sub> at the saw-cut tip reaches the fracture toughness
          ({fmt(toKI(cracking.activationKI ?? 0), 3)} vs
          {fmt(toKI(cracking.activationToughness ?? 0), 3)} {kiUnit}). From that hour the joint works
          as a free joint and the stress built up in the slab is released.
        </div>
      {:else if cracking.sawCutHour !== undefined && cracking.naturalCrackHour === undefined && $stressResults?.hourlyResults.some((r) => r.regime === 'jointed')}
        <div class="rounded border border-gray-200 bg-gray-50 p-3 text-xs text-gray-700">
          The saw-cut joint does not crack through within the analysis window: K<sub>ᵢ</sub> at the
          saw-cut tip stays below the fracture toughness (or no toughness was available), so the
          ligament under the cut is still intact and the slab remains almost fully restrained after
          the cut.
        </div>
      {/if}
      {#if cracking.exceedanceHoursAfterRelief.length}
        <div class="rounded border border-orange-200 bg-orange-50 p-3 text-xs text-orange-900">
          Demand still reaches the tensile strength at
          {cracking.exceedanceHoursAfterRelief.length} hour(s) after the joint/crack relieved the
          slab (first: {when(cracking.exceedanceHoursAfterRelief[0])}) — expect additional cracking.
          The model forms one crack and does not subdivide the panel further.
        </div>
      {/if}
    {/if}

    <div class="rounded-lg border bg-white p-4 shadow-sm">
      <div class="h-[360px] w-full" bind:this={chartStress}></div>
      <details class="mt-2 rounded border border-gray-200 bg-gray-50 p-2 text-xs text-gray-700">
        <summary class="cursor-pointer font-medium text-gray-800">How to read this chart</summary>
        <ul class="mt-1 list-disc space-y-1 pl-4">
          <li>
            The <strong>red curve</strong> is the tension the slab carries, after creep, on whichever
            face is in more tension. The <strong>green dashed curve</strong> is the tensile strength
            the concrete has gained so far. Cracking is predicted when the red curve reaches the
            green one. The gap between them is the margin; the σ/f<sub>t</sub> column of the table
            gives it as a ratio (1.0 = cracking).
          </li>
          <li>
            The <strong>blue dashed line</strong> is the planned saw-cut. What you want to see is the
            red curve staying below the green curve until after that line. A
            <strong>red dashed line</strong> before the saw-cut means the slab cracks on its own
            before it is cut, and the verdict above will say the saw-cut is too late. The
            <strong>orange dashed line</strong> is the latest safe saw-cut time.
          </li>
          <li>
            Stress rises and falls with the daily temperature cycle. Watch the first night after
            placement: the concrete cools while its strength is still low.
          </li>
          <li>
            Once the joint is cut (or the slab cracks) restraint is relieved and the stress drops.
          </li>
          <li>
            If the margin is small, the usual levers are an earlier saw-cut, a shorter joint
            spacing, or a smaller early-age temperature drop (placement time and concrete
            temperature).
          </li>
          {#if rainSpans.length}
            <li>Hatched bands are forecast rain, from which point the results are not reliable.</li>
          {/if}
        </ul>
      </details>
      <p class="mt-2 text-xs text-gray-600">
        <strong>Governing face:</strong> the slab surface, top or bottom, in greater tension at that
        hour. When the top of the slab is cooler than the bottom (typically overnight), curling puts
        the top surface in tension. When the top is warmer (typically afternoon), the bottom surface
        is in tension. Each hour the larger of the two creep-adjusted stresses (tension positive) is
        compared with the tensile strength. Both faces are plotted separately in the next chart.
      </p>
      {#if firstCrackHour !== undefined}
        <p class="mt-2 text-xs text-gray-500">
          The red dashed line marks the first crack at <strong>{when(firstCrackHour)}</strong> —
          {#if firstCrackAfterRelief}
            the first hour the creep-adjusted demand reaches the tensile strength after the
            joint/crack had already relieved the slab. The model forms one crack and does not
            subdivide the panel further, so this is where the next crack would form.
          {:else}
            the hour the creep-adjusted demand first reached the tensile strength while the slab was
            still continuous, breaking it.
          {/if}
          The blue dashed line, where shown, is the planned saw-cut.
        </p>
      {/if}
      {#if elasticStressHidden}
        <p class="mt-2 text-xs text-gray-500">
          The elastic total starts hidden on this chart. Without creep relaxation the restrained
          slab accumulates stress far beyond the creep-adjusted range, so plotting it flattens the
          curves the cracking check actually turns on. Click <strong>Elastic total</strong> in the
          legend to bring it back and rescale.
        </p>
      {/if}
    </div>
    <div class="rounded-lg border bg-white p-4 shadow-sm">
      <div class="h-[360px] w-full" bind:this={chartFibre}></div>
      <details class="mt-2 rounded border border-gray-200 bg-gray-50 p-2 text-xs text-gray-700">
        <summary class="cursor-pointer font-medium text-gray-800">How to read this chart</summary>
        <ul class="mt-1 list-disc space-y-1 pl-4">
          <li>
            Each curve is the creep-adjusted stress on one face of the slab (tension positive). The
            red curve on the chart above is the larger of the two at each hour.
          </li>
          <li>
            The top face goes into tension when the top is cooler than the bottom (typically
            overnight); the bottom face when the top is warmer (typically afternoon). Where the
            curves cross, the gradient has reversed and tension has moved to the other face.
          </li>
          <li>
            Look for which face carries the highest tension and at what hour. That is the face and
            time of day the cracking check above is driven by.
          </li>
        </ul>
      </details>
      <p class="mt-2 text-xs text-gray-500">
        Top and bottom extreme-fiber stresses after creep relaxation. Crossing of the two
        curves indicates a diurnal gradient reversal that shifts tension between faces.
      </p>
    </div>
    <div class="rounded-lg border bg-white p-4 shadow-sm">
      <div class="h-[360px] w-full" bind:this={chartKI}></div>
      <details class="mt-2 rounded border border-gray-200 bg-gray-50 p-2 text-xs text-gray-700">
        <summary class="cursor-pointer font-medium text-gray-800">How to read this chart</summary>
        <ul class="mt-1 list-disc space-y-1 pl-4">
          <li>
            K<sub>ᵢ</sub> measures how strongly the stress concentrates at the tip of the saw-cut,
            which is what drives a crack down from the cut so that it forms at the joint.
          </li>
          <li>
            It is zero before the cut is made, with no saw-cut depth entered, and once a crack has
            run through the section (a natural crack, or the joint itself cracking through). At the
            saw-cut hour it jumps, because the notch takes up the stress already in the slab.
          </li>
          <li>
            Positive values open the saw-cut (cooling, or a top surface cooler than the bottom);
            negative values close it.
          </li>
          <li>
            When K<sub>ᵢ</sub> reaches the fracture toughness K<sub>IC</sub> (dashed line) the joint
            cracks through and starts working as a free joint. The saw-cut timing verdict above is
            still based on stress versus strength before the cut.
          </li>
        </ul>
      </details>
      {#if elasticKIHidden}
        <p class="mt-2 text-xs text-gray-500">
          The elastic Kᵢ starts hidden for the same reason as the elastic total above — it is an
          unrelaxed reference that would otherwise set the axis. Click it in the legend to show it.
        </p>
      {/if}
      {#if !$stressParams.sawcutNormalized}
        <p class="mt-2 text-xs text-gray-500">
          Kᵢ is zero without a sawcut. Set a sawcut depth above to engage the joint
          fracture-mechanics coefficients.
        </p>
      {/if}
    </div>

    <!-- Table -->
    <div class="rounded-lg border bg-white p-4 shadow-sm">
      <div class="mb-2 flex items-center justify-between">
        <h3 class="text-lg font-semibold">Hourly Results</h3>
        <button class="rounded border px-3 py-1 text-xs hover:bg-gray-50" on:click={downloadCsv}>
          Download CSV
        </button>
      </div>
      <div class="max-h-96 overflow-auto rounded-lg border">
        <table class="min-w-full text-xs">
          <thead class="sticky top-0 z-10 bg-gray-50">
            <tr>
              <th class="border-b px-3 py-2 text-left font-medium text-gray-600">Hours after placement</th>
              <th class="border-b px-3 py-2 text-right font-medium text-gray-600">E (psi)</th>
              <th class="border-b px-3 py-2 text-right font-medium text-gray-600">ΔT*<sub>c</sub> ({tUnit})</th>
              <th class="border-b px-3 py-2 text-right font-medium text-gray-600">ΔT*<sub>g</sub> ({tUnit})</th>
              <th class="border-b px-3 py-2 text-right font-medium text-gray-600">σ elastic ({stressUnit})</th>
              <th class="border-b px-3 py-2 text-right font-medium text-gray-600">σ creep ({stressUnit})</th>
              <th class="border-b px-3 py-2 text-right font-medium text-gray-600">σ top ({stressUnit})</th>
              <th class="border-b px-3 py-2 text-right font-medium text-gray-600">σ bottom ({stressUnit})</th>
              <th class="border-b px-3 py-2 text-right font-medium text-gray-600">σ governing face ({stressUnit})</th>
              <th class="border-b px-3 py-2 text-right font-medium text-gray-600">f<sub>t</sub> ({stressUnit})</th>
              <th class="border-b px-3 py-2 text-right font-medium text-gray-600">σ/f<sub>t</sub></th>
              <th class="border-b px-3 py-2 text-left font-medium text-gray-600">Regime</th>
              <th class="border-b px-3 py-2 text-right font-medium text-gray-600">Kᵢ creep ({kiUnit})</th>
            </tr>
          </thead>
          <tbody>
            {#each $stressResults.hourlyResults as r, i (r.hour)}
              {@const c = $stressResults.creepResults[i]}
              <tr
                class="border-t border-gray-100 hover:bg-gray-50 {r.hour ===
                cracking?.naturalCrackHour
                  ? 'bg-red-50'
                  : ''}"
              >
                <td class="px-3 py-1 font-mono">{r.hour}</td>
                <td class="px-3 py-1 text-right font-mono">{fmt(r.elasticModulus, 0)}</td>
                <td class="px-3 py-1 text-right font-mono">{fmt(toDeltaT(r.pseudoUniformTemp), 2)}</td>
                <td class="px-3 py-1 text-right font-mono">{fmt(toDeltaT(r.pseudoGradientTemp), 2)}</td>
                <td class="px-3 py-1 text-right font-mono">{fmt(toStress(r.totalStress), 1)}</td>
                <td class="px-3 py-1 text-right font-mono">{fmt(toStress(c.creepTotalStress), 1)}</td>
                <td class="px-3 py-1 text-right font-mono">{fmt(toStress(c.creepStressTop), 1)}</td>
                <td class="px-3 py-1 text-right font-mono">{fmt(toStress(c.creepStressBottom), 1)}</td>
                <td class="px-3 py-1 text-right font-mono font-semibold">{fmt(toStress(c.creepMaxTensile), 1)}</td>
                <td class="px-3 py-1 text-right font-mono">
                  {c.tensileStrength > 0 ? fmt(toStress(c.tensileStrength), 1) : '—'}
                </td>
                <td
                  class="px-3 py-1 text-right font-mono {c.demandCapacityRatio >= 1
                    ? 'font-semibold text-red-700'
                    : ''}"
                >
                  {c.tensileStrength > 0 ? fmt(c.demandCapacityRatio, 2) : '—'}
                </td>
                <td class="px-3 py-1 {r.regime === 'cracked' ? 'font-semibold text-red-700' : 'text-gray-600'}">
                  {regimeLabel[r.regime]}
                </td>
                <td class="px-3 py-1 text-right font-mono">{fmt(toKI(c.creepKI), 3)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      <p class="mt-2 text-xs text-gray-500">
        ΔT* values are the pseudo-temperatures (post B⁻¹ transformation) actually applied to
        the elastic analysis, not the raw thermal differences. σ/f<sub>t</sub> is the creep-adjusted
        demand over the maturity-based tensile strength; the regime column shows whether the slab was
        continuous (infinite), saw-cut with the ligament under the cut still intact, working as a
        free joint after the saw-cut cracked through, or broken by a natural crack. σ elastic is the
        hour's own stress increment; at the hour the regime changes it also contains the stress
        released by the cut or crack. At the crack hour the tabulated stress is the relieved
        post-crack value — the demand that broke the slab is quoted in the verdict above.
      </p>
    </div>
  {/if}
</div>
