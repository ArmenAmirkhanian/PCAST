<script>
  import { onMount, createEventDispatcher } from 'svelte';
  import { PUBLIC_MAPTILER_KEY } from '$env/static/public';

  const defaultStyleUrl = PUBLIC_MAPTILER_KEY
    ? `https://api.maptiler.com/maps/streets/style.json?key=${PUBLIC_MAPTILER_KEY}`
    : 'https://api.maptiler.com/maps/streets/style.json';

  export let center = [-87.5692, 33.2098];
  /** @type {any[]} */
  export let points = []; // array of [lng, lat], e.g. [[-86.75,33.56], ...]
  export let styleUrl = defaultStyleUrl; // override from parent to use a different provider or style
  /** When true, a click on the map emits `pick` with { lng, lat } (project-pin placement). */
  export let pickable = false;
  const dispatch = createEventDispatcher();
  /** @type {HTMLDivElement} */
  let el;
  /** @type {any} maplibre-gl Map, loaded dynamically in onMount */
  let map;

  $: if (map) map.getCanvas().style.cursor = pickable ? 'crosshair' : '';

  // Non-center points (e.g., stations)
  function toPointsFC() {
    return {
      type: 'FeatureCollection',
      features: points
        .filter((p) => p[0] !== center?.[0] || p[1] !== center?.[1])
        .map((c, i) => ({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: c },
          properties: { idx: i }
        }))
    };
  }

  // Center point highlighted separately
  function toCenterFC() {
    if (!center) return { type: 'FeatureCollection', features: [] };
    return {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        geometry: { type: 'Point', coordinates: center },
        properties: { isCenter: true }
      }]
    };
  }

  onMount(async () => {
    const maplibregl = (await import('maplibre-gl')).default;
    map = new maplibregl.Map({ container: el, style: styleUrl, center, zoom: 9 });

    map.on('load', () => {
      map.addSource('center-point', { type: 'geojson', data: toCenterFC() });
      map.addSource('points', { type: 'geojson', data: toPointsFC() });

      map.addLayer({
        id: 'center-circle',
        type: 'circle',
        source: 'center-point',
        paint: {
          'circle-radius': 9,
          'circle-color': '#2563eb',
          'circle-stroke-color': '#fff',
          'circle-stroke-width': 3
        }
      });

      map.addLayer({
        id: 'points-circles',
        type: 'circle',
        source: 'points',
        paint: {
          'circle-radius': 6,
          'circle-color': '#e53935',
          'circle-stroke-color': '#fff',
          'circle-stroke-width': 2
        }
      });
      map.on('click', (/** @type {{ lngLat: { lng: number; lat: number } }} */ e) => {
        if (pickable) dispatch('pick', { lng: e.lngLat.lng, lat: e.lngLat.lat });
      });
      map.getCanvas().style.cursor = pickable ? 'crosshair' : '';

      // Fit bounds
      const all = [center, ...points].filter(Boolean);
      if (all.length) {
        const b = new maplibregl.LngLatBounds(all[0], all[0]);
        all.forEach(p => b.extend(p));
        map.fitBounds(b, { padding: 40, duration: 0 });
      }
    });

  });

  // If data changes later, update sources and re-fit map
  $: if (center && points && el && map?.getSource?.('points')) {
    map.getSource('points').setData(toPointsFC());
    map.getSource('center-point').setData(toCenterFC());

    // Re-fit bounds to show new location with more surrounding area
    import('maplibre-gl').then(({ default: maplibregl }) => {
      const all = [center, ...points].filter(Boolean);
      if (all.length) {
        // While the user is placing the pin they have zoomed to where they
        // want it; re-fitting to the default zoom after every click would
        // throw that away. Only move the view if the pin itself is off-screen
        // (e.g. coordinates were typed in); stations may sit outside the view.
        if (pickable && center && map.getBounds().contains(center)) return;
        const b = new maplibregl.LngLatBounds(all[0], all[0]);
        all.forEach(p => b.extend(p));
        // Use maxZoom to match the default zoom level (9)
        map.fitBounds(b, { padding: 60, duration: 500, maxZoom: 9 });
      }
    });
  }
</script>

<div bind:this={el} style="height:420px;width:100%;border-radius:10px;overflow:hidden;"></div>
