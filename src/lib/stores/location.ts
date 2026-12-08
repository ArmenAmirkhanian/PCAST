import { derived, writable } from 'svelte/store';
import { projectInfo } from '$lib/stores/form';
import { resolveLocation } from '$lib/location';
import placesIndex from '$lib/data/places-index.json';
import type { Airport, PlacesIndex, ProjectLocation } from '$lib/types';

const places = placesIndex as PlacesIndex;

/**
 * The airport list is ~400 KB, so it is fetched only once someone chooses the
 * airport mode rather than shipping with every page load. Null until loaded.
 */
export const airportsIndex = writable<Airport[] | null>(null);

let loading: Promise<void> | null = null;
export function loadAirports(): Promise<void> {
  loading ??= import('$lib/data/airports-index.json')
    .then((mod) => airportsIndex.set((mod.default ?? mod) as Airport[]))
    .catch((err) => {
      loading = null;
      console.error('Failed to load airport list:', err);
    });
  return loading;
}

/**
 * The project site — the single source every consumer reads: the Project Info
 * map, the Environment tab's weather lookups, and the report.
 */
export const projectLocation = derived<[typeof projectInfo, typeof airportsIndex], ProjectLocation | null>(
  [projectInfo, airportsIndex],
  ([$info, $airports]) => {
    if ($info.locationMode === 'airport' && !$airports) void loadAirports();
    return resolveLocation($info, places, $airports);
  }
);
