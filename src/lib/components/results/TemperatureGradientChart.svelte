<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { browser } from '$app/environment';
  import {
    projectInfo,
    materials,
    slabLayout,
    weatherHourlyData,
    thermalGradientResults,
    hydrationModelResults,
    thermalDisplayHours,
    type WeatherHourlyRow
  } from '$lib/stores/form';
  import { get } from 'svelte/store';
  import { unitSystem, fToC } from '$lib/stores/units';
  import type { UnitSystem } from '$lib/types';
  import { runModel } from '$lib/models/illitherm/run';
  import type { ModelInput, WeatherRow } from '$lib/models/illitherm/types';
  import type { Layout, PlotData } from 'plotly.js';
  import { hourColor, hourDash, hourLabelAnnotations, MAX_LABELLED_HOURS } from '$lib/utils/thermalProfileChart';
  import { weatherSource } from '$lib/stores/form';
  import WeatherSourceBadge from '$lib/components/ui/WeatherSourceBadge.svelte';
  import FieldHelp from '$lib/components/ui/FieldHelp.svelte';
  import { sharedInputErrors } from '$lib/stores/validation';
  import { checkLimit } from '$lib/guidance/validate';

  // Additional thermal model inputs not sourced from other tabs
  let Hu = 375000; // J/kg — total heat of hydration (default: Type I/II)
  let cc = 350;    // kg/m³ — cement content (canonical; the model works in SI)

  // Cement content is entered in lb/yd³ under US units and kg/m³ under metric.
  // `cc` stays in kg/m³; `ccShown` is the number in the input box. A unit
  // switch re-derives the box from `cc`, rounded to a whole number.
  const LBYD3_PER_KGM3 = 1.6855549;
  const ccToDisplay = (kgm3: number, sys: UnitSystem) =>
    sys === 'us' ? kgm3 * LBYD3_PER_KGM3 : kgm3;
  const ccFromDisplay = (v: number, sys: UnitSystem) =>
    sys === 'us' ? v / LBYD3_PER_KGM3 : v;
  let ccSys: UnitSystem = get(unitSystem);
  let ccShown: number | null = Math.round(ccToDisplay(cc, ccSys));
  function syncCc(sys: UnitSystem) {
    if (sys === ccSys) return;
    ccSys = sys;
    ccShown = Math.round(ccToDisplay(cc, sys));
  }
  $: syncCc($unitSystem);
  function onCcInput(e: Event) {
    const v = (e.currentTarget as HTMLInputElement).valueAsNumber;
    ccShown = Number.isFinite(v) ? v : null;
    if (Number.isFinite(v)) cc = ccFromDisplay(v, ccSys);
  }
  $: ccUnit = $unitSystem === 'us' ? 'lb/yd³' : 'kg/m³';
  $: ccDefaultText = $unitSystem === 'us' ? '590 lb/yd³ (350 kg/m³)' : '350 kg/m³';

  // Hu stays in J/kg in both unit systems (heat of hydration is reported in SI
  // in the literature); under US units the BTU/lb equivalent is shown for reference.
  const BTULB_PER_JKG = 1 / 2326;

  // Hours 0–71 after placement available for display (results[h] is h hours
  // after placement). The selection lives in a store so the PDF report plots
  // the same curves shown here.
  const ALL_HOURS = Array.from({ length: 72 }, (_, i) => i);
  $: selectedHours = new Set<number>($thermalDisplayHours);
  const setSelectedHours = (next: Set<number>) =>
    thermalDisplayHours.set([...next].sort((a, b) => a - b));

  // Run state
  let isRunning = false;
  let runError = '';
  let hasRun = false;

  // Plotly
  let Plotly: any = null;
  let plotlyReady = false;
  let chartRef: HTMLDivElement | null = null;

  // Hard limits (see $lib/guidance/limits.ts). Cement content is checked in
  // the unit shown, converted to kg/m³ first.
  $: huError = checkLimit('heatOfHydrationJkg', typeof Hu === 'number' ? Hu : '', {
    fmt: (v) => `${v.toLocaleString()} J/kg`
  });
  $: ccError = checkLimit(
    'cementContentKgM3',
    ccShown === null ? '' : ccFromDisplay(ccShown, $unitSystem),
    { fmt: (v) => `${Math.round(ccToDisplay(v, $unitSystem))} ${ccUnit}` }
  );
  $: limitErrors = [
    ...$sharedInputErrors.thermalBlocking,
    ...(huError ? [huError] : []),
    ...(ccError ? [ccError] : [])
  ];

  // Validation — what must be done before the model can run
  $: missingInputs = (() => {
    const issues: string[] = [];
    if (!$weatherHourlyData.length)
      issues.push('Run the SQL lookup in the Environment tab to load weather data.');
    if (!$slabLayout.thickness)
      issues.push('Enter slab thickness in the Slab Layout tab.');
    if (typeof $projectInfo.deliveryTempF !== 'number')
      issues.push('Enter the concrete temperature at placement in the Project Info tab.');
    return issues;
  })();

  function estimateSolarRad(hour: number, cloudPct: number | null): number {
    if (hour < 6 || hour > 20) return 0;
    const sunFraction = Math.sin(Math.PI * (hour - 6) / 14);
    const cloudFactor = cloudPct !== null ? 1 - (cloudPct / 100) * 0.75 : 0.5;
    return Math.max(0, 600 * sunFraction * cloudFactor);
  }

  function toWeatherRows(data: WeatherHourlyRow[]): WeatherRow[] {
    return data.slice(0, 72).map((row) => ({
      year:      row.year,
      month:     row.month,
      day:       row.day,
      hour:      row.hour,
      airTemp:   row.airTempC,
      windSpeed: row.windMps,
      // Not read by the illitherm physics (see physics.ts: convection, long-wave
      // radiation and solar only), so it cannot change any result. Carried as
      // the real dew point where the source has one, ready for a future
      // humidity-aware boundary condition.
      dewPoint:  row.dewPointC ?? row.airTempC - 5,
      solarRad:  estimateSolarRad(row.hour, row.cloudPct)
    }));
  }

  function buildModelInput(): ModelInput | null {
    const weather = $weatherHourlyData;
    const slab    = $slabLayout;
    if (!weather.length || !slab.thickness) return null;

    const pi = $projectInfo;
    if (typeof pi.deliveryTempF !== 'number') return null;
    const deliveryTempC = fToC(pi.deliveryTempF);

    const thicknessM = (slab.thickness as number) * 0.0254;

    // Prefer Schindler-Folliard results from Materials tab; fall back to literature defaults
    const sfResults = $hydrationModelResults['schindler-folliard'];
    const sfInputs  = $materials.hydrationModelInputs;
    const alphau    = sfResults?.alpha_u ?? 0.87;
    const tau       = sfResults?.tau     ?? 12.5;
    const beta      = sfResults?.beta    ?? 1.0;
    const EaRaw     = sfInputs['schindler-folliard__E'];
    const Ea        = typeof EaRaw === 'number' ? EaRaw : 33500;

    return {
      controls:  { numStepsPerHour: 4, spinUpReps: 2, numPointsTopLayer: 11 },
      surface:   { albedo: 0.5, emissivity: 0.9 },
      layers: [{
        thickness:           thicknessM,
        thermalConductivity: 1.5,
        heatCapacity:        840,
        density:             2300,
        numLayerElements:    10
      }],
      weather:   toWeatherRows(weather),
      hydration: {
        alphau,
        tau,
        Ea,
        R:         8.3144,
        Hu,
        cc,
        beta,
        Tr:        23,
        Tdelivery: deliveryTempC
      }
    };
  }

  async function runAnalysis() {
    isRunning = true;
    runError  = '';
    try {
      if (limitErrors.length) {
        runError = 'Correct the highlighted inputs before running.';
        return;
      }
      const input = buildModelInput();
      if (!input) {
        runError = 'Missing required inputs. See checklist above.';
        return;
      }
      const output = runModel(input);
      thermalGradientResults.set(output);
      hasRun = true;
      await tick(); // ensure {#if hasRun} renders chartRef into DOM
      await renderChart();
    } catch (e) {
      runError = e instanceof Error ? e.message : String(e);
    } finally {
      isRunning = false;
    }
  }

  function buildTraces(): PlotData[] {
    const results = $thermalGradientResults;
    if (!results || !$slabLayout.thickness) return [];

    const sys        = $unitSystem;
    const thicknessM = ($slabLayout.thickness as number) * 0.0254;
    const numPoints  = results.results[0]?.temps.length ?? 11;

    // Evenly-spaced depth positions from surface (0) to bottom (thickness)
    const depthsM       = Array.from({ length: numPoints }, (_, i) => (thicknessM / (numPoints - 1)) * i);
    const depthsDisplay = sys === 'us'
      ? depthsM.map((d) => d * 39.3701) // m → in
      : depthsM.map((d) => d * 1000);   // m → mm

    const traces: PlotData[] = [];
    let plotted = 0;
    for (let i = 0; i < results.results.length; i++) {
      const label = i; // results[i] is i hours after placement
      if (!selectedHours.has(label)) continue;
      const row   = results.results[i];
      const temps = sys === 'us'
        ? row.temps.map((t) => t * 1.8 + 32)
        : row.temps;
      traces.push({
        x:             temps,
        y:             depthsDisplay,
        mode:          'lines',
        name:          `${label} h`,
        line:          { color: hourColor(label), dash: hourDash(plotted++), width: 2 },
        hovertemplate: sys === 'us'
          ? `%{x:.1f}°F at %{y:.2f} in<extra>${label} h after placement</extra>`
          : `%{x:.1f}°C at %{y:.0f} mm<extra>${label} h after placement</extra>`
      } as PlotData);
    }
    return traces;
  }

  async function renderChart() {
    if (!browser || !Plotly || !chartRef || !$thermalGradientResults) return;
    const sys    = $unitSystem;
    const traces = buildTraces();
    const allTemps = traces.flatMap((t) => t.x as number[]);
    const { annotations, extraTopMargin } = hourLabelAnnotations(
      traces.map((t) => ({
        hour: Number(String(t.name).replace(' h', '')),
        surfaceTemp: (t.x as number[])[0],
        surfaceDepth: (t.y as number[])[0]
      })),
      allTemps.length ? Math.max(...allTemps) - Math.min(...allTemps) : 0
    );
    const layout: Partial<Layout> = {
      title:  { text: 'Slab Temperature Gradient Over Time', font: { size: 16 } },
      xaxis:  {
        title: {
          text: sys === 'us' ? 'Temperature (°F)' : 'Temperature (°C)',
          font: { size: 13 }
        },
        tickfont: { size: 12 }
      },
      yaxis:  {
        title: {
          text: sys === 'us' ? 'Depth (in)' : 'Depth (mm)',
          font: { size: 13 }
        },
        tickfont:  { size: 12 },
        autorange: 'reversed'
      },
      legend:    { title: { text: 'Hours after placement' } },
      annotations: annotations as Layout['annotations'],
      height:    500 + extraTopMargin,
      margin:    { t: 55 + extraTopMargin, r: 20, b: 70, l: 80 },
      hovermode: 'closest'
    };
    await Plotly.react(chartRef, traces, layout, { responsive: true, displaylogo: false });
  }

  // Re-render whenever selected hours, unit system, or results change
  $: if (plotlyReady && hasRun && $thermalGradientResults && selectedHours && $unitSystem) {
    renderChart();
  }

  onMount(async () => {
    if (!browser) return;
    const mod = await import('plotly.js-dist-min');
    Plotly       = (mod as any).default ?? mod;
    plotlyReady  = true;
    if (hasRun && $thermalGradientResults) await renderChart();
  });

  function toggleHour(h: number) {
    const next = new Set(selectedHours);
    if (next.has(h)) next.delete(h); else next.add(h);
    setSelectedHours(next);
  }
  function selectAll()         { setSelectedHours(new Set(ALL_HOURS)); }
  function clearAll()          { setSelectedHours(new Set()); }
  function selectEvery(n: number) {
    setSelectedHours(new Set(ALL_HOURS.filter((h) => h % n === 0)));
  }
</script>

<div class="space-y-4">

  <WeatherSourceBadge />

  <!-- Prerequisite warnings -->
  {#if missingInputs.length}
    <div class="rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
      <p class="font-medium mb-1">Complete these steps before running the analysis:</p>
      <ul class="list-disc pl-4 space-y-0.5">
        {#each missingInputs as msg}
          <li>{msg}</li>
        {/each}
      </ul>
    </div>
  {/if}

  <!-- Thermal model parameter inputs -->
  <div class="rounded-lg border bg-white p-4 shadow-sm">
    <h3 class="text-lg font-semibold mb-3">Thermal Model Parameters</h3>
    <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 max-w-lg">
      <div class="flex flex-col gap-1">
        <label for="input-hu" class="text-sm font-medium">
          Total Heat of Hydration, H<sub>u</sub> (J/kg)<FieldHelp key="heatOfHydration" />
        </label>
        <input
          id="input-hu"
          type="number"
          class="border rounded-lg p-2 text-sm"
          class:border-red-500={!!huError}
          bind:value={Hu}
          min="0"
          step="1000" />
        <p class="text-xs text-gray-500">
          Default: 375,000 J/kg (Type I/II){#if $unitSystem === 'us' && typeof Hu === 'number'}
            · Entered value ≈ {(Hu * BTULB_PER_JKG).toFixed(1)} BTU/lb{/if}
        </p>
        {#if huError}<p class="text-xs text-red-700">{huError}</p>{/if}
      </div>
      <div class="flex flex-col gap-1">
        <label for="input-cc" class="text-sm font-medium">
          Cement Content, c<sub>c</sub> ({ccUnit})<FieldHelp key="cementContent" />
        </label>
        <input
          id="input-cc"
          type="number"
          class="border rounded-lg p-2 text-sm"
          class:border-red-500={!!ccError}
          value={ccShown}
          on:input={onCcInput}
          min="0"
          step="10" />
        <p class="text-xs text-gray-500">Default: {ccDefaultText}</p>
        {#if ccError}<p class="text-xs text-red-700">{ccError}</p>{/if}
      </div>
    </div>
    {#if $hydrationModelResults['schindler-folliard']}
      <p class="text-xs text-green-700 mt-3">
        Using α<sub>u</sub>, τ, β, and E<sub>a</sub> from the Schindler-Folliard model in the
        Materials tab.
      </p>
    {:else}
      <p class="text-xs text-gray-500 mt-3">
        Hydration shape parameters (α<sub>u</sub>, τ, β) using literature defaults for Type I/II
        cement. Run the Schindler-Folliard model in the Materials tab to use project-specific
        values.
      </p>
    {/if}
  </div>

  <!-- Hour selector -->
  <div class="rounded-lg border bg-white p-4 shadow-sm">
    <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
      <h3 class="text-lg font-semibold">Hours After Placement to Display</h3>
      <div class="flex flex-wrap gap-2">
        <button
          class="rounded border px-2 py-1 text-xs hover:bg-gray-50"
          on:click={selectAll}>All</button>
        <button
          class="rounded border px-2 py-1 text-xs hover:bg-gray-50"
          on:click={clearAll}>None</button>
        <button
          class="rounded border px-2 py-1 text-xs hover:bg-gray-50"
          on:click={() => selectEvery(6)}>Every 6 hrs</button>
        <button
          class="rounded border px-2 py-1 text-xs hover:bg-gray-50"
          on:click={() => selectEvery(12)}>Every 12 hrs</button>
        <button
          class="rounded border px-2 py-1 text-xs hover:bg-gray-50"
          on:click={() => selectEvery(24)}>Every 24 hrs</button>
      </div>
    </div>

    <!-- 12-column compact checkbox grid -->
    <div class="grid grid-cols-12 gap-0.5">
      {#each ALL_HOURS as h}
        <label
          class="flex cursor-pointer flex-col items-center gap-0.5 rounded p-1 text-xs hover:bg-blue-50
                 {selectedHours.has(h) ? 'bg-blue-50' : ''}">
          <input
            type="checkbox"
            class="h-3 w-3"
            checked={selectedHours.has(h)}
            on:change={() => toggleHour(h)} />
          <span class="text-gray-600 leading-none">{h}</span>
        </label>
      {/each}
    </div>
    <p class="mt-2 text-xs text-gray-500">
      {selectedHours.size} of 72 hours selected{#if selectedHours.size > MAX_LABELLED_HOURS}
        · Lines are labeled with their hour when {MAX_LABELLED_HOURS} or fewer are selected; use the legend or hover for more.{/if}
    </p>
  </div>

  <!-- Calculate button -->
  <div class="flex items-center gap-3">
    <button
      class="rounded-lg bg-blue-600 px-5 py-2 text-white transition hover:bg-blue-700
             disabled:cursor-not-allowed disabled:bg-gray-400"
      on:click={runAnalysis}
      disabled={isRunning || !!missingInputs.length || !!limitErrors.length}>
      {#if isRunning}Running…{:else}Calculate Temperature Gradient{/if}
    </button>
    {#if runError}
      <span class="text-sm text-red-600">{runError}</span>
    {/if}
  </div>
  {#if limitErrors.length}
    <div class="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
      <p class="mb-1 font-medium">Correct these inputs before running:</p>
      <ul class="list-disc space-y-0.5 pl-4">
        {#each limitErrors as msg}<li>{msg}</li>{/each}
      </ul>
    </div>
  {/if}

  <!-- Chart + description -->
  {#if hasRun}
    <div class="rounded-lg border bg-white p-4 shadow-sm">
      <h3 class="text-lg font-semibold mb-1">Slab Temperature Gradient Over Time</h3>
      <div class="h-[500px] w-full" bind:this={chartRef}></div>
      <p class="mt-3 text-xs text-gray-500 leading-relaxed">
        Temperature profiles through the slab depth computed using the illitherm finite-element
        thermal model (JCAS2 hydration kinetics). Each plotted line represents the temperature
        distribution at a specific hour after concrete placement. Ambient temperature, wind
        speed, and cloud cover are sourced from the <strong>Environment</strong> tab:
        {#if $weatherSource === 'forecast'}
          the live 72-hour NOAA/NWS gridded forecast at the project coordinates.
        {:else if $weatherSource === 'manual'}
          a 72-hour table supplied by the user.
        {:else}
          72-hour NOAA climate normals (1991–2020), inverse-distance weighted to the project site
          from the three nearest stations.
        {/if}
        Humidity is not a thermal-model input. Slab thickness is taken from
        the <strong>Slab Layout</strong> tab. Hydration parameters
        (α<sub>u</sub>, τ, β, E<sub>a</sub>) are
        {#if $hydrationModelResults['schindler-folliard']}
          taken from the Schindler-Folliard model in the <strong>Materials</strong> tab.
        {:else}
          using literature defaults for Type I/II cement; run the Schindler-Folliard model in
          the <strong>Materials</strong> tab for project-specific values.
        {/if}
        The y-axis runs from slab surface (top) to slab bottom.
      </p>
    </div>
  {/if}

</div>
