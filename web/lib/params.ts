// Defensive URL param parsing. Invalid input never throws: it falls back to a
// default and the page rewrites the URL to the canonical form.

import { addDays, utcDate } from "./format";

export type Mode = "day" | "range";
export type OutcomeFilter = "all" | "up" | "down" | "slow" | "invalid";
export type View = "counted" | "all";
export type Sort = "asc" | "desc";
export type DispositionFilter = "counted" | "duplicate" | "excluded" | "rejected";

export interface DashboardParams {
  mode: Mode;
  from: string;
  to: string;
  service: string | null;
  outcome: OutcomeFilter;
  flag: string | null;
  issues: boolean;
  disposition: DispositionFilter | null;
  view: View;
  sort: Sort;
  page: number;
  fromISO: string;
  toISO: string;
}

export interface ParseOptions {
  periodStart: string;
  periodEnd: string;
  services: string[];
  flags: string[];
}

export interface ParsedParams {
  params: DashboardParams;
  canonical: string;
  defaultFrom: string;
  defaultTo: string;
}

type Raw = Record<string, string | string[] | undefined>;

function one(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

function isDate(s: string | undefined): s is string {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function parseDashboardParams(
  raw: Raw,
  opts: ParseOptions,
): ParsedParams {
  const defaultFrom = utcDate(opts.periodStart);
  // period_end is exclusive (last slot + 15 min).
  const defaultTo = new Date(Date.parse(opts.periodEnd) - 1)
    .toISOString()
    .slice(0, 10);

  const mode: Mode = one(raw.mode) === "day" ? "day" : "range";

  let from = isDate(one(raw.from)) ? one(raw.from)! : defaultFrom;
  let to = isDate(one(raw.to)) ? one(raw.to)! : defaultTo;

  // Clamp to the upload period, then swap if inverted.
  if (from < defaultFrom) from = defaultFrom;
  if (from > defaultTo) from = defaultTo;
  if (to < defaultFrom) to = defaultFrom;
  if (to > defaultTo) to = defaultTo;
  if (from > to) [from, to] = [to, from];

  if (mode === "day") to = from;

  const serviceRaw = one(raw.service);
  const service =
    serviceRaw && opts.services.includes(serviceRaw) ? serviceRaw : null;

  const outcomeRaw = one(raw.outcome);
  const outcome: OutcomeFilter = (
    ["all", "up", "down", "slow", "invalid"] as const
  ).includes(outcomeRaw as OutcomeFilter)
    ? (outcomeRaw as OutcomeFilter)
    : "all";

  const flagRaw = one(raw.flag);
  const flag = flagRaw && opts.flags.includes(flagRaw) ? flagRaw : null;

  const issues = one(raw.issues) === "1";
  const dispositionRaw = one(raw.disposition);
  const disposition = (["counted", "duplicate", "excluded", "rejected"] as const)
    .includes(dispositionRaw as DispositionFilter)
    ? dispositionRaw as DispositionFilter : null;
  const view: View = one(raw.view) === "all" ? "all" : "counted";
  const sort: Sort = one(raw.sort) === "desc" ? "desc" : "asc";

  const pageText = one(raw.page) ?? "1";
  const pageRaw = /^\d+$/.test(pageText) ? Number(pageText) : NaN;
  const page = Number.isSafeInteger(pageRaw) && pageRaw >= 1 ? pageRaw : 1;

  const fromISO = `${from}T00:00:00.000Z`;
  const toISO = `${addDays(to, 1)}T00:00:00.000Z`;

  const params: DashboardParams = {
    mode,
    from,
    to,
    service,
    outcome,
    flag,
    issues,
    disposition,
    view,
    sort,
    page,
    fromISO,
    toISO,
  };

  // Canonical URL: omit defaults so shared links stay short.
  const q = new URLSearchParams();
  if (mode === "day") q.set("mode", "day");
  if (from !== defaultFrom) q.set("from", from);
  if (mode === "range" && to !== defaultTo) q.set("to", to);
  if (service) q.set("service", service);
  if (outcome !== "all") q.set("outcome", outcome);
  if (flag) q.set("flag", flag);
  if (issues) q.set("issues", "1");
  if (disposition) q.set("disposition", disposition);
  if (view === "all") q.set("view", "all");
  if (sort === "desc") q.set("sort", "desc");
  if (page > 1) q.set("page", String(page));

  return { params, canonical: q.toString(), defaultFrom, defaultTo };
}
