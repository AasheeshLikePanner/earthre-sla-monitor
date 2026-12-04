// All formatting is UTC and server-safe (no `toLocaleString` without a zone).
// Numbers are tabular in the UI via the `.num` class.

const int = new Intl.NumberFormat("en-US");

export function fmtInt(v: number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  return int.format(v);
}

export function fmtPct(v: number | null | undefined, dp = 2): string {
  if (v === null || v === undefined) return "—";
  return `${v.toFixed(dp)}%`;
}

export function fmtLatency(v: number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  return `${Number.isInteger(v) ? int.format(v) : int.format(Number(v.toFixed(1)))} ms`;
}

export function fmtBytes(v: number): string {
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
  return `${(v / 1024 / 1024).toFixed(2)} MB`;
}

export function fmtDuration(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return "0m";
  // Hours only (never "1d 21h") so 45h 30m reads the same everywhere.
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function parts(iso: string) {
  const d = new Date(iso);
  return {
    y: d.getUTCFullYear(),
    mo: MONTHS[d.getUTCMonth()],
    day: d.getUTCDate(),
    h: String(d.getUTCHours()).padStart(2, "0"),
    mi: String(d.getUTCMinutes()).padStart(2, "0"),
  };
}

/** Apr 22, 2025 04:15 */
export function fmtDateTime(iso: string): string {
  const p = parts(iso);
  return `${p.mo} ${p.day}, ${p.y} ${p.h}:${p.mi}`;
}

/** 2025-04-22 04:15 (logs table, mono + UTC column label). */
export function fmtLogTime(iso: string): string {
  return `${utcDate(iso)} ${fmtTime(iso)}`;
}

/** 04:15 */
export function fmtTime(iso: string): string {
  const p = parts(iso);
  return `${p.h}:${p.mi}`;
}

/** Apr 22, 2025 */
export function fmtDate(iso: string): string {
  const p = parts(iso);
  return `${p.mo} ${p.day}, ${p.y}`;
}

/** Apr 22 */
export function fmtDay(iso: string): string {
  const p = parts(iso);
  return `${p.mo} ${p.day}`;
}

/** Apr 2025 */
export function fmtMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

/** The user's local time, only ever used in a tooltip. */
export function fmtLocal(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${fmtInt(n)} ${n === 1 ? one : many}`;
}

/** YYYY-MM-DD from an ISO timestamp, in UTC. */
export function utcDate(iso: string): string {
  return new Date(iso).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  const t = Date.parse(`${date}T00:00:00Z`) + days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000,
  );
}
