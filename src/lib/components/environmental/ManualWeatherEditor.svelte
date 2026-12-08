<script lang="ts">
  /**
   * Editable 72-hour weather table for the "Manual" source (TAC comment F-45).
   *
   * Holds its own draft; nothing reaches the analysis until the user presses
   * Apply and the draft passes validation. The draft survives switching tabs and
   * re-applying, and is cleared only on request.
   */
  import { createEventDispatcher } from 'svelte';
  import type { WeatherHourlyRow } from '$lib/stores/form';
  import { cToF, fToC } from '$lib/stores/units';
  import {
    emptyManualRows,
    hoursMissingRh,
    manualRowsToCsv,
    parseManualCsv,
    validateManualRows,
    type CalendarHour,
    type ManualField,
    type ManualRow
  } from '$lib/utils/manualWeather';

  /** The series last loaded from normals or the forecast, offered as a starting point. */
  export let seed: WeatherHourlyRow[] = [];
  /** Calendar label for each hour; null until Project Info has a start date. */
  export let calendar: CalendarHour[] | null = null;
  export let us = true;
  /** Whether the current draft is what the analysis is using. */
  export let applied = false;

  const dispatch = createEventDispatcher<{ apply: ManualRow[] }>();
  const MPH_PER_MPS = 2.23694;

  let rows: ManualRow[] = emptyManualRows();
  let csvText = '';
  let csvOpen = false;
  let csvMessages: string[] = [];
  let csvSummary = '';
  let errors: string[] = [];
  /** Set by any edit after Apply, so the user can see the analysis is stale. */
  let dirty = false;

  $: tempUnit = us ? '°F' : '°C';
  $: windUnit = us ? 'mph' : 'm/s';
  $: isEmpty = rows.every((r) => Object.values(r).every((v) => v === null));
  $: seedUsable = seed.length >= rows.length;

  // Start from the last lookup when the table is still blank.
  let seededOnce = false;
  $: if (!seededOnce && isEmpty && seedUsable) {
    fillFromSeed();
    seededOnce = true;
  }

  function fillFromSeed() {
    const byOffset = new Map(seed.map((r) => [r.offsetHr, r]));
    rows = rows.map((_, i) => {
      const s = byOffset.get(i);
      return s
        ? {
            airTempC: s.airTempC,
            windMps: s.windMps,
            cloudPct: s.cloudPct,
            rhPct: s.rhPct ?? null
          }
        : { airTempC: null, windMps: null, cloudPct: null, rhPct: null };
    });
    markEdited();
  }

  function clearAll() {
    rows = emptyManualRows();
    errors = [];
    markEdited();
  }

  function markEdited() {
    dirty = true;
    errors = [];
  }

  /**
   * SI → the number shown in a cell. `isUs` is passed rather than read from
   * `us` so the template re-renders every cell when the unit system changes.
   */
  function shown(field: ManualField, v: number | null, isUs: boolean): string {
    if (v === null) return '';
    if (field === 'airTempC') return (isUs ? cToF(v) : v).toFixed(1);
    if (field === 'windMps') return (isUs ? v * MPH_PER_MPS : v).toFixed(1);
    return v.toFixed(0);
  }

  /** A cell edit → SI. Blank clears the cell; text that is not a number is kept out. */
  function setCell(i: number, field: ManualField, raw: string) {
    const text = raw.trim();
    let v: number | null = null;
    if (text !== '') {
      const n = Number(text);
      if (!Number.isFinite(n)) return;
      v =
        field === 'airTempC' ? (us ? fToC(n) : n) : field === 'windMps' ? (us ? n / MPH_PER_MPS : n) : n;
    }
    rows[i] = { ...rows[i], [field]: v };
    rows = rows;
    markEdited();
  }

  function importCsv() {
    const r = parseManualCsv(csvText, us);
    csvMessages = r.errors;
    if (!r.imported.length) {
      csvSummary = 'Nothing imported.';
      return;
    }
    rows = rows.map((row, i) => r.rows[i] ?? row);
    csvSummary = `Imported ${r.imported.length} hour${r.imported.length === 1 ? '' : 's'}.`;
    markEdited();
  }

  function downloadCsv() {
    const blob = new Blob([manualRowsToCsv(rows, us)], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'pcast-manual-weather.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  function apply() {
    errors = validateManualRows(rows);
    if (!calendar) errors = ['Set the start date and hour in Project Info first.', ...errors];
    if (errors.length) return;
    dirty = false;
    dispatch('apply', rows.map((r) => ({ ...r })));
  }

  $: noRh = hoursMissingRh(rows);
  const stamp = (c: CalendarHour) =>
    `${String(c.month).padStart(2, '0')}-${String(c.day).padStart(2, '0')} ${String(c.hour).padStart(2, '0')}:00`;

  $: fields = [
    { key: 'airTempC', label: `Air temp (${tempUnit})` },
    { key: 'windMps', label: `Wind (${windUnit})` },
    { key: 'cloudPct', label: 'Cloud (%)' },
    { key: 'rhPct', label: 'RH (%)' }
  ] as { key: ManualField; label: string }[];
</script>

<div class="space-y-3 rounded border bg-white p-3 text-sm shadow-sm">
  <div class="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
    <div class="space-y-1">
      <p class="font-semibold">User-supplied hourly weather</p>
      <p class="text-xs text-gray-600">
        Enter or paste 72 hours, starting at the placement hour (0 h after placement). Use it for a private or
        longer-range forecast, a what-if scenario, or data from a site station. Air temperature,
        wind and cloud cover are required. Relative humidity is optional, but the plastic-shrinkage
        evaporation check skips any hour without it. Wind is the 10 m (33 ft) value weather services
        report.
      </p>
    </div>
    <div class="flex shrink-0 flex-wrap gap-2">
      {#if seedUsable}
        <button
          type="button"
          class="rounded border border-gray-300 bg-white px-2 py-1 text-xs hover:bg-gray-50"
          on:click={fillFromSeed}>Fill from last lookup</button>
      {/if}
      <button
        type="button"
        class="rounded border border-gray-300 bg-white px-2 py-1 text-xs hover:bg-gray-50"
        on:click={() => (csvOpen = !csvOpen)}>{csvOpen ? 'Hide CSV paste' : 'Paste CSV…'}</button>
      <button
        type="button"
        class="rounded border border-gray-300 bg-white px-2 py-1 text-xs hover:bg-gray-50"
        on:click={downloadCsv}>Download CSV</button>
      <button
        type="button"
        class="rounded border border-gray-300 bg-white px-2 py-1 text-xs hover:bg-gray-50"
        on:click={clearAll}>Clear</button>
    </div>
  </div>

  {#if csvOpen}
    <div class="space-y-2 rounded border bg-gray-50 p-3">
      <p class="text-xs text-gray-700">
        Columns: <span class="font-mono">hour, air temp ({tempUnit}), wind ({windUnit}), cloud (%),
          RH (%)</span>. Hour is hours after placement, 0–71. Comma, tab or semicolon separated, so you can paste a block
        straight from a spreadsheet. A header line is skipped. Only the hours you paste are replaced.
        Units follow the unit system selected at the top of the page.
      </p>
      <textarea
        class="h-32 w-full rounded border p-2 font-mono text-xs"
        placeholder={us ? 'hour,temp_F,wind_mph,cloud_pct,rh_pct\n0,78,6,10,35' : 'hour,temp_C,wind_mps,cloud_pct,rh_pct\n0,25.5,2.7,10,35'}
        bind:value={csvText}></textarea>
      <div class="flex items-center gap-3">
        <button
          type="button"
          class="rounded bg-gray-700 px-3 py-1 text-xs text-white hover:bg-gray-800"
          on:click={importCsv}>Import</button>
        {#if csvSummary}<span class="text-xs text-gray-700">{csvSummary}</span>{/if}
      </div>
      {#if csvMessages.length}
        <ul class="list-disc pl-5 text-xs text-amber-800">
          {#each csvMessages.slice(0, 8) as m}<li>{m}</li>{/each}
          {#if csvMessages.length > 8}<li>…and {csvMessages.length - 8} more.</li>{/if}
        </ul>
      {/if}
    </div>
  {/if}

  <div class="max-h-[28rem] overflow-auto rounded border">
    <table class="min-w-full text-left text-xs">
      <thead class="sticky top-0 bg-gray-50 text-gray-600">
        <tr>
          <th class="px-2 py-1">Hours after placement</th>
          <th class="px-2 py-1">Month-Day Hr</th>
          {#each fields as f}<th class="px-2 py-1">{f.label}</th>{/each}
        </tr>
      </thead>
      <tbody>
        {#each rows as row, i}
          <tr class="border-t">
            <td class="px-2 py-0.5 text-gray-600">{i}</td>
            <td class="px-2 py-0.5 font-mono text-gray-600">{calendar ? stamp(calendar[i]) : '—'}</td>
            {#each fields as f}
              <td class="px-1 py-0.5">
                <input
                  class="w-20 rounded border px-1 py-0.5 text-right"
                  inputmode="decimal"
                  aria-label="{f.label} at {i} h after placement"
                  value={shown(f.key, row[f.key], us)}
                  on:change={(e) => setCell(i, f.key, e.currentTarget.value)} />
              </td>
            {/each}
          </tr>
        {/each}
      </tbody>
    </table>
  </div>

  {#if errors.length}
    <ul class="list-disc rounded border border-red-200 bg-red-50 py-2 pl-7 pr-3 text-xs text-red-800">
      {#each errors as e}<li>{e}</li>{/each}
    </ul>
  {/if}

  <div class="flex flex-wrap items-center gap-3">
    <button
      type="button"
      class="rounded-lg bg-blue-600 px-4 py-2 text-white transition hover:bg-blue-700"
      on:click={apply}>Apply to analysis</button>
    {#if applied && !dirty}
      <span class="text-xs text-green-700">Applied. The analysis tabs are using this table.</span>
    {:else if applied && dirty}
      <span class="text-xs text-amber-800">Edited since last applied. Press Apply to use the changes.</span>
    {:else}
      <span class="text-xs text-gray-600">Not applied yet.</span>
    {/if}
    {#if !isEmpty && noRh.length && noRh.length < rows.length}
      <span class="text-xs text-gray-500">{noRh.length} hour(s) have no RH.</span>
    {:else if !isEmpty && noRh.length === rows.length}
      <span class="text-xs text-gray-500">No RH entered, so the evaporation check will not run.</span>
    {/if}
  </div>
</div>
