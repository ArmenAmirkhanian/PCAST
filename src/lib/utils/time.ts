const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

/**
 * Today's date as `yyyy-mm-dd` in the **browser's local** timezone.
 *
 * `new Date().toISOString().slice(0,10)` returns the *UTC* date, which for a
 * US user in the evening is already tomorrow. Anything that compares against
 * what the user thinks "today" means must use this instead.
 */
export function localTodayISO(now: Date = new Date()): string {
  return toLocalISODate(now);
}

/**
 * Whether a `yyyy-mm-dd` date is before today in the browser's local
 * timezone. A past start can only be analyzed with climate normals: NWS
 * forecasts reach forward only.
 */
export function isPastLocalDate(iso: string, now: Date = new Date()): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) && iso < localTodayISO(now);
}

function toLocalISODate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

// Whether the live NWS forecast can serve a given start deliberately has no
// helper here. It is not a calendar question — it depends on how far ahead NWS
// has actually issued data for that grid cell, which moves every hour. See
// `assessCoverage` in `$lib/server/nws-parse`.

/** Wall-clock fields of an instant, rendered in an IANA timezone. */
export type ZonedParts = {
  year: number;
  month: number; // 1–12
  day: number;
  hour: number; // 0–23
  minute: number;
  second: number;
};

const zonedFormatters = new Map<string, Intl.DateTimeFormat>();

function zonedFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = zonedFormatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23', // not hour12:false — that yields "24" for midnight
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
    zonedFormatters.set(timeZone, fmt);
  }
  return fmt;
}

/** Break an epoch-millisecond instant into wall-clock fields in `timeZone`. */
export function utcMsToZonedParts(ms: number, timeZone: string): ZonedParts {
  const parts = zonedFormatter(timeZone).formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second')
  };
}

/** Offset of `timeZone` from UTC at instant `ms`, in milliseconds (east positive). */
function zoneOffsetMs(ms: number, timeZone: string): number {
  const p = utcMsToZonedParts(ms, timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms;
}

/**
 * Resolve a wall-clock date/hour in an IANA timezone to an epoch-millisecond
 * instant.
 *
 * Two passes: the first offset guess is taken at the naive UTC instant, the
 * second re-reads the offset at the corrected instant so DST transitions land
 * on the right side. Times that do not exist (the spring-forward gap) resolve
 * to the instant one hour before the jump; ambiguous times (the fall-back
 * repeat) resolve to the first occurrence. Both are deterministic, which is
 * what matters here — a placement scheduled inside a DST gap is pathological
 * either way.
 *
 * @param dateISO `yyyy-mm-dd`
 * @param hour    0–23 local wall-clock hour
 */
export function zonedToUtcMs(dateISO: string, hour: number, timeZone: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateISO);
  if (!m) throw new Error(`Invalid date: ${dateISO}`);
  const naive = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), hour);
  const firstPass = naive - zoneOffsetMs(naive, timeZone);
  return naive - zoneOffsetMs(firstPass, timeZone);
}

export { MS_PER_HOUR, MS_PER_DAY };

export function buildWholeHours(): {label: string; value: string}[] {
  return Array.from({ length: 24 }, (_, h) => {
    const label = new Date(0, 0, 0, h).toLocaleTimeString([], { hour: 'numeric' });
    const value = `${String(h).padStart(2, '0')}:00`;
    return { label, value };
  });
}

/**
 * Parse a 24-hour "HH:MM" clock string to its integer hour (0–23), or null
 * when missing/unparseable.
 */
export function parseClockHour(value: string): number | null {
  if (!value) return null;
  const m = /^(\d{1,2}):/.exec(value.trim());
  if (!m) return null;
  const h = Number(m[1]);
  return Number.isInteger(h) && h >= 0 && h <= 23 ? h : null;
}

// ---------------------------------------------------------------------------
// Hours after placement
// ---------------------------------------------------------------------------
//
// Every hour in the app — weather `offsetHr`, thermal `results[h]`, maturity
// `hour`, stress `hour`, and every hour shown to a user — is whole hours after
// placement, measured from the placement start time entered on Project Info
// (there is no end-of-pour time). Hour 0 is the placement instant.

/** Saw-cut times offered on the Slab Layout tab, in whole hours after placement. */
export const SAW_CUT_HOUR_CHOICES: number[] = Array.from({ length: 48 }, (_, i) => i + 1);

/**
 * The saw-cut input (whole hours after placement) as the stress model takes
 * it; undefined when it is unset.
 */
export function sawCutHour(elapsed: number | ''): number | undefined {
  if (typeof elapsed !== 'number' || !Number.isFinite(elapsed) || elapsed < 1) return undefined;
  return Math.round(elapsed);
}

/**
 * Wall-clock time `elapsed` hours after placement, e.g. "Tue, Dec 9, 5:00 PM".
 *
 * Plain calendar arithmetic on the placement date and hour: a daylight-saving
 * change inside the window is not applied, which shifts the label by at most
 * one hour on two nights a year. Returns null when the placement date or time
 * is unset.
 *
 * @param dateISO        Placement date, `yyyy-mm-dd` (projectInfo.date)
 * @param placementClock Placement time, "HH:MM" (projectInfo.startHour)
 */
export function clockAfterPlacement(
  dateISO: string,
  placementClock: string,
  elapsed: number
): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateISO ?? '');
  const start = parseClockHour(placementClock);
  if (!m || start === null || !Number.isFinite(elapsed)) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), start + elapsed));
  return d.toLocaleString('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

/**
 * "10 h after placement (Tue, Dec 9, 5:00 PM)" — the one way a saw-cut or
 * crack time is quoted to a user. The clock part is dropped when the placement
 * date/time is unset.
 */
export function describeHour(
  elapsed: number,
  dateISO: string,
  placementClock: string
): string {
  const clock = clockAfterPlacement(dateISO, placementClock, elapsed);
  return clock ? `${elapsed} h after placement (${clock})` : `${elapsed} h after placement`;
}
