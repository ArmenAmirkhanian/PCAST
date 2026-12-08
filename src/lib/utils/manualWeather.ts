/**
 * User-supplied hourly weather (the "Manual" weather source).
 *
 * TAC comment F-45: engineers are asked for a go/no-go several days to a week
 * before a pour — beyond the NWS forecast horizon — and want to run the tool on
 * their own estimates (a private forecast, a scenario, observed data from a
 * site station). The Environment tab offers an editable 72-hour table for that;
 * this module holds its pure logic: the calendar for each hour, CSV import, and
 * validation.
 *
 * Values are held in SI (°C, m/s, %), the same units every other weather source
 * delivers, so nothing downstream needs to know the series was typed in.
 * Conversion to and from the user's unit system happens only at the edges
 * (`parseManualCsv`, `manualRowsToCsv`).
 */

import { MS_PER_HOUR } from '$lib/utils/time';

// Local copies: the units store reads localStorage at import, which a pure
// module (and its tests) must not depend on.
const fToC = (f: number) => ((f - 32) * 5) / 9;
const cToF = (c: number) => (c * 9) / 5 + 32;

export const MANUAL_HOURS = 72;

const MPH_PER_MPS = 2.23694;

/** One editable hour. Null means the cell is empty. */
export type ManualRow = {
  airTempC: number | null;
  windMps: number | null;
  cloudPct: number | null;
  rhPct: number | null;
};

export const emptyManualRow = (): ManualRow => ({
  airTempC: null,
  windMps: null,
  cloudPct: null,
  rhPct: null
});

export const emptyManualRows = (): ManualRow[] =>
  Array.from({ length: MANUAL_HOURS }, emptyManualRow);

/** Plausible-range limits (SI). Outside these a value is almost certainly a typo or a unit mix-up. */
export const MANUAL_LIMITS = {
  airTempC: { min: -40, max: 55 },
  windMps: { min: 0, max: 45 },
  cloudPct: { min: 0, max: 100 },
  rhPct: { min: 1, max: 100 }
} as const;

export type ManualField = keyof ManualRow;

export type CalendarHour = { year: number; month: number; day: number; hour: number };

/**
 * Site-local calendar fields for each of the 72 hours from the project start
 * date and hour. Plain wall-clock arithmetic (no timezone), matching how the
 * normals path labels its hours.
 */
export function manualCalendar(dateISO: string, startHour: number): CalendarHour[] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateISO);
  if (!m) return null;
  const base = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), startHour);
  if (!Number.isFinite(base)) return null;
  return Array.from({ length: MANUAL_HOURS }, (_, i) => {
    const d = new Date(base + i * MS_PER_HOUR);
    return {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
      hour: d.getUTCHours()
    };
  });
}

/** Problems that block applying the table, one per offending cell group. */
export function validateManualRows(rows: ManualRow[]): string[] {
  const errors: string[] = [];
  if (rows.length !== MANUAL_HOURS) {
    errors.push(`The table must have ${MANUAL_HOURS} hours; it has ${rows.length}.`);
    return errors;
  }
  const missing = (field: ManualField) =>
    rows.map((r, i) => (r[field] === null ? i + 1 : null)).filter((h): h is number => h !== null);
  const outOfRange = (field: ManualField) =>
    rows
      .map((r, i) => {
        const v = r[field];
        const { min, max } = MANUAL_LIMITS[field];
        return v !== null && (!Number.isFinite(v) || v < min || v > max) ? i + 1 : null;
      })
      .filter((h): h is number => h !== null);

  const required: [ManualField, string][] = [
    ['airTempC', 'Air temperature'],
    ['windMps', 'Wind speed'],
    ['cloudPct', 'Cloud cover']
  ];
  for (const [field, label] of required) {
    const gaps = missing(field);
    if (gaps.length) errors.push(`${label} is missing for ${spanList(gaps)}.`);
  }
  const ranged: [ManualField, string][] = [...required, ['rhPct', 'Relative humidity']];
  for (const [field, label] of ranged) {
    const bad = outOfRange(field);
    if (bad.length) errors.push(`${label} is outside the plausible range for ${spanList(bad)}.`);
  }
  return errors;
}

/** Hours with no relative humidity — allowed, but the evaporation check skips them. */
export function hoursMissingRh(rows: ManualRow[]): number[] {
  return rows.map((r, i) => (r.rhPct === null ? i + 1 : null)).filter((h): h is number => h !== null);
}

export type CsvImport = {
  /** Rows indexed 0–71; `null` where the CSV did not supply that hour. */
  rows: (ManualRow | null)[];
  /** Hours (1–72) the CSV supplied. */
  imported: number[];
  /** Per-line problems; lines with problems are skipped. */
  errors: string[];
};

/**
 * Parse pasted CSV / spreadsheet text.
 *
 * Columns, in order: hour (1–72, 1 = placement hour), air temperature, wind
 * speed, cloud cover (%), relative humidity (%, optional). Temperature and wind
 * are in the user's selected units (°F / mph, or °C / m/s). Comma, tab or
 * semicolon separated, so a block copied straight out of Excel works. A first
 * line that is not numeric is taken as a header and skipped; blank lines are
 * ignored. Only the hours supplied are imported.
 */
export function parseManualCsv(text: string, us: boolean): CsvImport {
  const rows: (ManualRow | null)[] = Array.from({ length: MANUAL_HOURS }, () => null);
  const imported: number[] = [];
  const errors: string[] = [];

  const lines = text.split(/\r?\n/);
  lines.forEach((raw, idx) => {
    const line = raw.trim();
    if (!line) return;
    const cells = line.split(/[,\t;]/).map((c) => c.trim());
    const lineNo = idx + 1;

    // Header: first non-empty line whose first cell is not a number.
    if (!imported.length && !errors.length && !isNumeric(cells[0])) return;

    if (cells.length < 4) {
      errors.push(`Line ${lineNo}: expected at least 4 columns (hour, temp, wind, cloud), found ${cells.length}.`);
      return;
    }
    const hour = Number(cells[0]);
    if (!Number.isInteger(hour) || hour < 1 || hour > MANUAL_HOURS) {
      errors.push(`Line ${lineNo}: hour must be a whole number from 1 to ${MANUAL_HOURS}.`);
      return;
    }
    const nums = cells.slice(1, 5).map((c) => (c === '' ? null : Number(c)));
    const bad = nums.findIndex((n) => n !== null && !Number.isFinite(n));
    if (bad >= 0) {
      errors.push(`Line ${lineNo}: "${cells[bad + 1]}" is not a number.`);
      return;
    }
    const [t, w, c, rh] = nums;
    if (rows[hour - 1]) errors.push(`Line ${lineNo}: hour ${hour} appears more than once; the later line wins.`);
    rows[hour - 1] = {
      airTempC: t === null ? null : us ? fToC(t) : t,
      windMps: w === null ? null : us ? w / MPH_PER_MPS : w,
      cloudPct: c ?? null,
      rhPct: rh ?? null
    };
    if (!imported.includes(hour)) imported.push(hour);
  });

  imported.sort((a, b) => a - b);
  return { rows, imported, errors };
}

/** The table as CSV in the user's units, the same layout `parseManualCsv` reads. */
export function manualRowsToCsv(rows: ManualRow[], us: boolean): string {
  const fmt = (v: number | null, dp: number) => (v === null ? '' : v.toFixed(dp));
  const header = us
    ? 'hour,air_temp_F,wind_mph,cloud_pct,rh_pct'
    : 'hour,air_temp_C,wind_mps,cloud_pct,rh_pct';
  const body = rows.map((r, i) =>
    [
      i + 1,
      fmt(r.airTempC === null ? null : us ? cToF(r.airTempC) : r.airTempC, 1),
      fmt(r.windMps === null ? null : us ? r.windMps * MPH_PER_MPS : r.windMps, 1),
      fmt(r.cloudPct, 0),
      fmt(r.rhPct, 0)
    ].join(',')
  );
  return [header, ...body].join('\n');
}

function isNumeric(s: string | undefined): boolean {
  return s !== undefined && s !== '' && Number.isFinite(Number(s));
}

/** "hours 3–5, 9" */
function spanList(hours: number[]): string {
  const parts: string[] = [];
  let i = 0;
  while (i < hours.length) {
    let j = i;
    while (j + 1 < hours.length && hours[j + 1] === hours[j] + 1) j++;
    parts.push(i === j ? `${hours[i]}` : `${hours[i]}–${hours[j]}`);
    i = j + 1;
  }
  return `hour${hours.length === 1 ? '' : 's'} ${parts.join(', ')}`;
}
