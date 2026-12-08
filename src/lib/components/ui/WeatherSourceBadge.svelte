<script lang="ts">
  /**
   * States which weather dataset the analysis on this tab ran on (TAC comment
   * F-47), so a result is never read as normals-based when it is not.
   */
  import { weatherSource, weatherHourlyData } from '$lib/stores/form';
  import { WEATHER_SOURCE_LABELS } from '$lib/types';

  const tone = {
    normals: 'border-gray-300 bg-gray-50 text-gray-800',
    forecast: 'border-green-300 bg-green-50 text-green-900',
    manual: 'border-violet-300 bg-violet-50 text-violet-900'
  } as const;
</script>

{#if $weatherHourlyData.length}
  <p class="inline-flex flex-wrap items-center gap-1 rounded border px-2 py-1 text-xs {tone[$weatherSource]}">
    <span class="font-semibold">Weather data:</span>
    <span>{WEATHER_SOURCE_LABELS[$weatherSource]}</span>
  </p>
{:else}
  <p class="inline-flex rounded border border-gray-200 bg-white px-2 py-1 text-xs text-gray-500">
    Weather data: none loaded. Run the lookup on the Environment tab.
  </p>
{/if}
