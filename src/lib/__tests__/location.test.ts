import { describe, it, expect } from 'vitest';
import {
  coordinateError,
  findAirport,
  isLikelyInUS,
  resolveLocation
} from '../location';
import type { Airport, PlacesIndex, ProjectInfoForm } from '../types';
import airportsJson from '../data/airports-index.json';

const PLACES: PlacesIndex = {
  AL: [
    { city: 'Tuscaloosa', latitude: 33.2098, longitude: -87.5692 },
    { city: 'Nowhere', latitude: null, longitude: null }
  ]
};

const AIRPORTS: Airport[] = [
  { code: 'TCL', icao: 'KTCL', name: 'Tuscaloosa National Airport', city: 'Tuscaloosa', state: 'AL', latitude: 33.2206, longitude: -87.6114 },
  { code: 'ABC', name: 'FAA-coded Field', city: 'A', state: 'TX', latitude: 30, longitude: -97 },
  { code: '1X1', iata: 'ABC', name: 'Other Field whose IATA is ABC', city: 'B', state: 'TX', latitude: 31, longitude: -98 }
];

const form = (patch: Partial<ProjectInfoForm>): ProjectInfoForm => ({
  locationMode: 'city',
  state: '',
  city: '',
  latitude: '',
  longitude: '',
  airportCode: '',
  date: '2026-07-10',
  startHour: '06:00',
  startTempF: '',
  deliveryTempF: '',
  ...patch
});

describe('coordinateError', () => {
  it('accepts valid coordinates', () => {
    expect(coordinateError(33.2, -87.5)).toBeNull();
    expect(coordinateError(0, 0)).toBeNull();
  });
  it('rejects blanks and out-of-range values', () => {
    expect(coordinateError('', -87)).toMatch(/both/);
    expect(coordinateError(91, -87)).toMatch(/Latitude/);
    expect(coordinateError(33, -181)).toMatch(/Longitude/);
    expect(coordinateError(NaN, 1)).toMatch(/numbers/);
  });
});

describe('isLikelyInUS', () => {
  it('recognises US regions', () => {
    expect(isLikelyInUS(33.2, -87.5)).toBe(true); // Alabama
    expect(isLikelyInUS(61.2, -149.9)).toBe(true); // Anchorage
    expect(isLikelyInUS(21.3, -157.8)).toBe(true); // Honolulu
    expect(isLikelyInUS(18.4, -66.1)).toBe(true); // San Juan
  });
  it('flags points elsewhere', () => {
    expect(isLikelyInUS(51.5, -0.1)).toBe(false); // London
    expect(isLikelyInUS(33.2, 87.5)).toBe(false); // sign slip on longitude
  });
});

describe('findAirport', () => {
  it('matches FAA, ICAO and IATA codes, case-insensitively', () => {
    expect(findAirport('tcl', AIRPORTS)?.code).toBe('TCL');
    expect(findAirport(' KTCL ', AIRPORTS)?.code).toBe('TCL');
  });
  it('prefers the FAA identifier when an IATA code collides', () => {
    expect(findAirport('ABC', AIRPORTS)?.name).toBe('FAA-coded Field');
  });
  it('returns null for short or unknown codes', () => {
    expect(findAirport('TC', AIRPORTS)).toBeNull();
    expect(findAirport('ZZZ', AIRPORTS)).toBeNull();
  });
  it('finds real airports in the bundled list', () => {
    const list = airportsJson as Airport[];
    expect(list.length).toBeGreaterThan(1000);
    expect(findAirport('BHM', list)?.state).toBe('AL');
    expect(findAirport('KATL', list)?.code).toBe('ATL');
    for (const a of list) {
      expect(Number.isFinite(a.latitude) && Number.isFinite(a.longitude), a.code).toBe(true);
    }
  });
});

describe('resolveLocation', () => {
  it('resolves a city', () => {
    const loc = resolveLocation(form({ state: 'AL', city: 'tuscaloosa' }), PLACES, null);
    expect(loc).toEqual({ latitude: 33.2098, longitude: -87.5692, label: 'Tuscaloosa, AL', source: 'city', state: 'AL' });
  });
  it('returns null for an unknown city or one without coordinates', () => {
    expect(resolveLocation(form({ state: 'AL', city: 'Atlantis' }), PLACES, null)).toBeNull();
    expect(resolveLocation(form({ state: 'AL', city: 'Nowhere' }), PLACES, null)).toBeNull();
  });
  it('resolves typed coordinates and ignores the city fields', () => {
    const loc = resolveLocation(
      form({ locationMode: 'coords', state: 'AL', city: 'Tuscaloosa', latitude: 32.5, longitude: -86.25 }),
      PLACES,
      null
    );
    expect(loc).toMatchObject({ latitude: 32.5, longitude: -86.25, source: 'coords', state: null });
    expect(loc?.label).toBe('Coordinates 32.5000, -86.2500');
  });
  it('returns null for invalid coordinates', () => {
    expect(resolveLocation(form({ locationMode: 'coords', latitude: 95, longitude: -86 }), PLACES, null)).toBeNull();
    expect(resolveLocation(form({ locationMode: 'coords', latitude: 33 }), PLACES, null)).toBeNull();
  });
  it('resolves an airport once the list is loaded', () => {
    const f = form({ locationMode: 'airport', airportCode: 'KTCL' });
    expect(resolveLocation(f, PLACES, null)).toBeNull();
    expect(resolveLocation(f, PLACES, AIRPORTS)).toMatchObject({
      latitude: 33.2206,
      longitude: -87.6114,
      source: 'airport',
      state: 'AL',
      label: 'TCL – Tuscaloosa National Airport (Tuscaloosa, AL)'
    });
  });
});
