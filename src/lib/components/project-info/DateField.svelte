<script lang="ts">
  import { projectInfo, updateProjectInfo } from '$lib/stores/form';
  import { get } from 'svelte/store';
  import { localTodayISO, isPastLocalDate } from '$lib/utils/time';
  // Local calendar date, not `toISOString()` — the UTC date is already
  // tomorrow for a US user in the evening.
  const todayISO = localTodayISO();
  let value = get(projectInfo).date || todayISO;
  function onChange(e: Event) {
    value = (e.target as HTMLInputElement).value;
    updateProjectInfo({ date: value });
  }
  $: isPast = isPastLocalDate($projectInfo.date);
</script>

<div class="flex flex-col gap-1">
  <label class="font-medium" for="placement-date">Date</label>
  <input id="placement-date" class="border rounded-lg p-2" type="date" bind:value={value} on:change={onChange} />
  {#if isPast}
    <p class="text-xs text-amber-700">
      Past date: the analysis will use climate normals — typical conditions for this calendar date,
      not the weather that actually occurred. Live forecasts exist only for upcoming hours, and
      observed historical weather is not yet supported.
    </p>
  {:else}
    <p class="text-xs text-gray-500">
      Climate normals cover any date, past or future. The Environment tab checks whether NOAA/NWS
      has issued live forecast data reaching over this date, and offers it if so.
    </p>
  {/if}
</div>
