#!/usr/bin/env node
/**
 * Rebuild src/lib/data/airports-index.json from the OurAirports dataset.
 *
 * OurAirports data is public domain: https://ourairports.com/data/
 *
 * Usage:
 *   curl -L -o airports.csv https://davidmegginson.github.io/ourairports-data/airports.csv
 *   node scripts/build-airports-index.mjs airports.csv
 *
 * Kept: every large and medium airport in the 50 states + DC, and small
 * airports that have either an IATA code or an all-letter three-character FAA
 * location identifier. Private strips (identifiers such as "AL12" or "1A9")
 * are left out, which keeps the bundle small and keeps the lookup to the
 * airports a paving project is realistically at.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const src = process.argv[2];
if (!src) {
  console.error('usage: node scripts/build-airports-index.mjs <airports.csv>');
  process.exit(1);
}

/** Minimal RFC 4180 parser: quoted fields, doubled quotes, commas in quotes. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const [header, ...body] = parseCsv(readFileSync(src, 'utf8'));
const col = Object.fromEntries(header.map((h, i) => [h, i]));
const get = (r, k) => (r[col[k]] ?? '').trim();

const KEEP_TYPES = new Set(['large_airport', 'medium_airport', 'small_airport']);

const out = [];
for (const r of body) {
  if (get(r, 'iso_country') !== 'US') continue;
  const type = get(r, 'type');
  if (!KEEP_TYPES.has(type)) continue;
  const faa = get(r, 'local_code');
  const iata = get(r, 'iata_code');
  if (type === 'small_airport' && !iata && !/^[A-Z]{3}$/.test(faa)) continue;
  const code = faa || iata;
  if (!code) continue;
  const lat = Number(get(r, 'latitude_deg'));
  const lon = Number(get(r, 'longitude_deg'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

  const entry = {
    code,
    name: get(r, 'name'),
    city: get(r, 'municipality'),
    state: get(r, 'iso_region').replace(/^US-/, ''),
    latitude: Math.round(lat * 1e6) / 1e6,
    longitude: Math.round(lon * 1e6) / 1e6
  };
  if (iata && iata !== code) entry.iata = iata;
  const icao = get(r, 'icao_code') || get(r, 'gps_code');
  if (icao && icao !== code) entry.icao = icao;
  out.push(entry);
}

out.sort((a, b) => a.code.localeCompare(b.code));

const here = path.dirname(fileURLToPath(import.meta.url));
const dest = path.join(here, '..', 'src', 'lib', 'data', 'airports-index.json');
writeFileSync(dest, '[\n' + out.map((e) => '  ' + JSON.stringify(e)).join(',\n') + '\n]\n');
console.log(`Wrote ${out.length} airports to ${path.relative(process.cwd(), dest)}`);
