<script lang="ts">
  import StateSelect from './StateSelect.svelte';
  import CityAutocomplete from './CityAutocomplete.svelte';
  import DateField from './DateField.svelte';
  import HourSelect from './HourSelect.svelte';
  import TempField from './TempField.svelte';
  import MapView from './MapView.svelte';
  import ProjectDetailsFields from './ProjectDetailsFields.svelte';
  import { site, stations, allPoints } from '$lib/stores/stations';
  import { projectInfo, updateProjectInfo } from '$lib/stores/form';
  import { projectLocation, airportsIndex, loadAirports } from '$lib/stores/location';
  import { coordinateError, findAirport, airportLabel, isLikelyInUS } from '$lib/location';
  import type { LocationMode, PlacesIndex } from '$lib/types';

  // parent passes placesIndex (prebuilt) down to CityAutocomplete
  export let placesIndex: PlacesIndex = {};

  const MODES: { id: LocationMode; label: string; hint: string }[] = [
    {
      id: 'city',
      label: 'City / State',
      hint: 'Uses the centroid of a Census place (city, town or village).'
    },
    {
      id: 'coords',
      label: 'Coordinates / Map',
      hint: 'Type latitude and longitude, or click the map to drop the project pin. Best for rural sites and long corridors.'
    },
    {
      id: 'airport',
      label: 'Airport Code',
      hint: 'FAA (e.g., TCL), IATA or ICAO (e.g., KTCL) identifier of a US airport.'
    }
  ];

  $: mode = $projectInfo.locationMode;

  function setMode(next: LocationMode) {
    if (next === mode) return;
    const patch: Partial<typeof $projectInfo> = { locationMode: next };
    // Carry the current site into coordinate mode so the user adjusts from
    // where they were rather than starting blank.
    if (next === 'coords' && $projectLocation && $projectInfo.latitude === '' && $projectInfo.longitude === '') {
      patch.latitude = round6($projectLocation.latitude);
      patch.longitude = round6($projectLocation.longitude);
    }
    if (next === 'airport') void loadAirports();
    updateProjectInfo(patch);
  }

  const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

  function onCoordInput(key: 'latitude' | 'longitude') {
    return (e: Event) => {
      const raw = (e.target as HTMLInputElement).value.trim();
      const v = raw === '' ? '' : Number(raw);
      updateProjectInfo({ [key]: v === '' || Number.isNaN(v) ? '' : v });
    };
  }

  function onMapPick(e: CustomEvent<{ lng: number; lat: number }>) {
    updateProjectInfo({ latitude: round6(e.detail.lat), longitude: round6(e.detail.lng) });
  }

  function onAirportInput(e: Event) {
    updateProjectInfo({ airportCode: (e.target as HTMLInputElement).value.toUpperCase().trim() });
  }

  $: coordError =
    mode === 'coords' && ($projectInfo.latitude !== '' || $projectInfo.longitude !== '')
      ? coordinateError($projectInfo.latitude, $projectInfo.longitude)
      : null;

  $: airportMatch =
    mode === 'airport' && $airportsIndex && $projectInfo.airportCode
      ? findAirport($projectInfo.airportCode, $airportsIndex)
      : null;

  $: outsideUS = $projectLocation
    ? !isLikelyInUS($projectLocation.latitude, $projectLocation.longitude)
    : false;

  // Re-center the map and fetch the nearest stations whenever the site moves.
  // Keyed on the coordinates so edits to the date or temperatures (which
  // rebuild the derived location object) do not refetch.
  let lastKey = '';
  $: {
    const loc = $projectLocation;
    const key = loc ? `${loc.latitude},${loc.longitude}` : '';
    if (key && key !== lastKey) {
      lastKey = key;
      site.set([loc!.longitude, loc!.latitude]);
      fetch(`/api/nearest?lat=${loc!.latitude}&lon=${loc!.longitude}&k=3`)
        .then((res) => res.json())
        .then((data) => {
          if (key !== lastKey) return; // superseded by a newer pick
          stations.set(
            data.map((s: { longitude: number; latitude: number }) => [s.longitude, s.latitude])
          );
        })
        .catch((err) => {
          console.error('Failed to fetch nearest stations:', err);
          stations.set([]);
        });
    }
  }

  const formatCoord = (value: number | null | undefined) =>
    value == null ? '' : value.toFixed(4);
</script>

<div class="space-y-8">
  <ProjectDetailsFields />

  <fieldset class="space-y-4">
    <legend class="text-lg font-semibold">Project Location</legend>

    <div class="flex flex-wrap gap-2" role="radiogroup" aria-label="How to specify the project location">
      {#each MODES as m}
        <button
          type="button"
          role="radio"
          aria-checked={mode === m.id}
          class="rounded-lg border px-3 py-2 text-sm transition {mode === m.id
            ? 'border-blue-600 bg-blue-600 text-white'
            : 'bg-white text-gray-700 hover:bg-gray-50'}"
          on:click={() => setMode(m.id)}>
          {m.label}
        </button>
      {/each}
    </div>
    <p class="text-xs text-gray-500">{MODES.find((m) => m.id === mode)?.hint}</p>

    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      {#if mode === 'city'}
        <StateSelect />
        <CityAutocomplete {placesIndex} />
      {:else if mode === 'airport'}
        <div class="flex flex-col gap-1 md:col-span-2">
          <label class="font-medium" for="airport-code">Airport Identifier</label>
          <input
            id="airport-code"
            class="border rounded-lg p-2 uppercase md:w-48"
            type="text"
            maxlength="4"
            autocomplete="off"
            placeholder="e.g., TCL"
            value={$projectInfo.airportCode}
            on:input={onAirportInput} />
          {#if !$airportsIndex}
            <p class="text-sm text-gray-500">Loading airport list…</p>
          {:else if airportMatch}
            <p class="text-sm text-green-700">{airportLabel(airportMatch)}</p>
          {:else if $projectInfo.airportCode.length >= 3}
            <p class="text-sm text-red-600">
              No US airport found with identifier “{$projectInfo.airportCode}”. Private strips are not
              listed; use Coordinates / Map instead.
            </p>
          {/if}
        </div>
      {/if}

      <div class="flex flex-col gap-1">
        <label class="font-medium" for="site-lat">Latitude (°N)</label>
        {#if mode === 'coords'}
          <input
            id="site-lat"
            class="border rounded-lg p-2"
            type="number"
            step="any"
            min="-90"
            max="90"
            placeholder="e.g., 33.2098"
            value={$projectInfo.latitude}
            on:change={onCoordInput('latitude')} />
        {:else}
          <input
            id="site-lat"
            class="border rounded-lg p-2 bg-gray-50 text-gray-700"
            value={formatCoord($projectLocation?.latitude)}
            readonly
            aria-readonly="true"
            placeholder={mode === 'airport' ? 'Enter an airport code' : 'Select a city'} />
        {/if}
      </div>
      <div class="flex flex-col gap-1">
        <label class="font-medium" for="site-lon">Longitude (°E; negative in the US)</label>
        {#if mode === 'coords'}
          <input
            id="site-lon"
            class="border rounded-lg p-2"
            type="number"
            step="any"
            min="-180"
            max="180"
            placeholder="e.g., -87.5692"
            value={$projectInfo.longitude}
            on:change={onCoordInput('longitude')} />
        {:else}
          <input
            id="site-lon"
            class="border rounded-lg p-2 bg-gray-50 text-gray-700"
            value={formatCoord($projectLocation?.longitude)}
            readonly
            aria-readonly="true"
            placeholder={mode === 'airport' ? 'Enter an airport code' : 'Select a city'} />
        {/if}
      </div>
      {#if coordError}
        <p class="text-sm text-red-600 md:col-span-2">{coordError}</p>
      {/if}
      {#if outsideUS}
        <p class="text-sm text-amber-700 md:col-span-2">
          This point appears to be outside the United States. NOAA climate normals and NWS
          forecasts cover US sites only; check the station distances on the Environment tab.
        </p>
      {/if}
    </div>
  </fieldset>

  <fieldset class="space-y-4">
    <legend class="text-lg font-semibold">Placement</legend>
    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      <DateField />
      <HourSelect />
      <TempField
        label="Concrete Temperature at Placement"
        keyF="deliveryTempF"
        help="Temperature of the fresh concrete as delivered and placed when paving starts (ASTM C1064, at discharge). Not the air temperature, which comes from the weather data on the Environment tab. Required." />
    </div>
    <div class="rounded border bg-gray-50 p-3 text-xs text-gray-700 space-y-1">
      <p class="font-medium">How this temperature is used, and how to estimate it ahead of time</p>
      <p>
        The analysis starts the slab at this temperature. It is the initial concrete temperature in
        the thermal model, the curing temperature that sets the default final-set time and the
        maturity calculation, and the concrete temperature in the plastic-shrinkage evaporation
        check. It is held as a single value for the placement; the thermal model then tracks how the
        slab temperature changes hour by hour.
      </p>
      <p>
        Before the pour, estimate it from the ready-mix supplier (recent batch tickets or plant
        records for the same mix and season), from recent placements on the project, or from the
        project specification's placement-temperature limits. If you are unsure, run the analysis at
        both ends of the expected range (for example, the specification's lower and upper limits)
        to see how sensitive the result is.
      </p>
    </div>
  </fieldset>

  <div class="space-y-2">
    <h3 class="text-lg font-semibold">Project Map</h3>
    {#if mode === 'coords'}
      <p class="text-sm text-gray-600">
        Click the map to place the project pin. Zoom in first for a precise location.
      </p>
    {/if}
    <MapView center={$site} points={$allPoints} pickable={mode === 'coords'} on:pick={onMapPick} />
    <p class="text-xs text-gray-500">
      Blue: project site. Red: the three nearest NOAA climate-normals stations, whose values are
      blended onto the site by inverse-distance weighting.
    </p>
  </div>
</div>
