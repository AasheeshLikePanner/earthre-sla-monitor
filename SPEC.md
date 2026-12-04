# SLA Monitoring Dashboard — Build Spec (Source of Truth)

> **For the implementing agent.** This document is the contract. Follow it exactly.
> If something here conflicts with your instinct, this document wins. If something is
> genuinely missing or wrong, stop, write the question at the top of `NOTES.md`, pick the
> most conservative option, and continue. Never silently change a rule in §5–§8: the golden
> numbers in §9 depend on them.
>
> Companion files (already in the repo):
> - `problem_statement.md`: the original assignment
> - `docs/reference_clean.py`: a slow Python reference of every rule in §5–§8 (no deps; run with `python3 -I`)
> - `docs/golden.json`: the exact output the TypeScript pipeline must reproduce for the 5 sample CSVs
> - `dataset_incident_log.json`: the answer key of real incidents (**tests only, never read by the app**)

---

## 0. TL;DR

Build a deployed web app where a user **uploads a messy health-check CSV**. A **Supabase Edge Function** (a real cloud serverless function) parses, validates, cleans and scores it, then writes it to **Supabase Postgres** in one transaction. A **Next.js dashboard on Vercel** shows two things on one screen:

1. **Top: a collapsible stats section.** It covers SLA per month, per-service health, incidents and data quality.
2. **Bottom: a logs table**, filterable by a single day or a date range (UTC).

Background color is **`#161616`**. The UI is dark, dense, calm and fast.

What the reviewers actually grade, in order:
1. **The data pipeline is trustworthy.** Every dirty row is handled on purpose, counted and explainable.
2. **The architecture is real.** Upload → cloud function → DB → dashboard, all live.
3. **The stats are well chosen** for on-call and billing users.
4. **The README** explains the decisions, the data findings and the assumptions.
5. **Commit history** shows incremental work.

---

## 1. Decisions (and why)

| Area | Choice | Why | Rejected |
|---|---|---|---|
| Frontend | **Next.js (latest stable, App Router) + TypeScript**, on **Vercel Hobby** | Server components can query the DB directly, with no extra API layer. Deploys by git push. Free. | Vite SPA (needs a separate API for reads) |
| UI kit | **Tailwind CSS v4 + shadcn/ui** (Radix primitives), **lucide-react** icons, **sonner** toasts, **Geist** font via `next/font` | Accessible primitives: Collapsible, Select, Tooltip, ToggleGroup. The code is copied into the repo, so it can be explained line by line. | MUI/Chakra (heavy, opinionated) |
| Charts | **None.** The uptime bars are plain `<button>` divs. | Ponytail ladder: a library isn't needed for colored bars. | recharts (adds 100 KB for one bar row) |
| Processing function | **Supabase Edge Function `ingest`** (Deno), deployed to Supabase cloud | A real stateless cloud function. 2 s CPU (I/O wait excluded), 150 s wall, 256 MB on Free. The browser calls it directly, so it **bypasses Vercel's 4.5 MB body limit**. | **Vercel Function:** 4.5 MB body cap on Hobby, and it blurs "separate function". **Cloudflare Worker Free:** **10 ms CPU limit**, and parsing a 1 MB CSV alone takes 10–20 ms. **AWS Lambda:** needs a credit card and IAM/API Gateway setup. |
| Database | **Supabase Postgres (Free: 500 MB)** | Same project as the function. Real SQL, so aggregates and `percentile_disc` work. RLS for read-only public access. | DynamoDB (aggregates are painful), SQLite (no free hosted option alongside a function) |
| DB driver in the function | **`npm:postgres` (postgres.js)** via `SUPABASE_DB_URL`, with `prepare: false` | Gives **one SQL transaction** for the whole upload (atomic) and fast multi-row inserts. | supabase-js REST inserts (no multi-table transaction; a partial upload becomes possible) |
| Dashboard reads | **supabase-js with the anon/publishable key**, from **Next.js server components only**, plus 1 SQL RPC for stats | Read-only RLS policy. Nothing is fetched client-side, so no data waterfalls. | Exposing the service key to Next.js |
| Function tests | **`deno test`** on a pure module, compared against `docs/golden.json` | The function runtime is Deno, so tests use the same runtime. | jest/vitest in a second runtime |
| CSV parser | **`jsr:@std/csv`** (Deno standard library) | Ladder rung 3: the stdlib handles RFC 4180 quoting and CRLF. | papaparse (`dynamicTyping` traps, silently renames duplicate headers) |

Default runtime facts (verified Dec 2026, from official docs):
- **Supabase Free:** 500 MB DB, 500k function invocations/month, 1 GB storage. **The project pauses after 7 days of inactivity** (see §16).
- **Supabase Edge Functions:** 2 s CPU, 150 s wall clock, 256 MB memory. The request body limit is **not documented**, so we enforce our own cap (5 MB) and test it.
- **Vercel Hobby:** 4.5 MB request body and 300 s max duration. Neither matters here, because uploads bypass Vercel.

---

## 2. Architecture

```
┌──────────────────────────┐   1. GET pages (SSR)    ┌──────────────────────────────┐
│ Browser                  │ ──────────────────────▶ │ Next.js on Vercel            │
│  /upload  (dropzone)     │ ◀────────────────────── │  server components read DB   │
│  /uploads/:id (dashboard)│   HTML with data        │  via supabase-js (anon key)  │
└────────────┬─────────────┘                         └──────────────┬───────────────┘
             │ 2. POST raw CSV (text/csv, ≤5 MB)                    │ 4. SELECT / RPC
             │    XHR, with upload progress                         │    (RLS: read-only)
             ▼                                                      ▼
┌──────────────────────────────┐  3. ONE transaction   ┌──────────────────────────────┐
│ Supabase Edge Function ingest│ ────────────────────▶ │ Supabase Postgres            │
│  decode → parse → validate → │   uploads             │  uploads, check_records,     │
│  clean → dedupe → slot →     │   check_records       │  slot_results, incidents     │
│  score → incidents → write   │   slot_results        │  + RPC dashboard_stats()     │
│  (stateless, pure module)    │   incidents           │                              │
└──────────────────────────────┘                       └──────────────────────────────┘
```

Request flow for one upload:
1. The user drops a file. The client checks the extension, size and header line (instant feedback). Then it sends `POST {SUPABASE_URL}/functions/v1/ingest?filename=<encoded>` with the raw bytes and `Content-Type: text/csv`.
2. The function decodes the bytes, computes `sha256`, runs the **pure pipeline** (§5–§8), and writes everything **in one transaction**.
3. The function returns `201 { upload_id, report }`, or `200 { duplicate: true, upload_id }` when the same file was already ingested.
4. The client shows the report card, then navigates to `/uploads/{id}`.
5. The dashboard server component loads stats (RPC) and one page of logs (query) using the URL's search params.

**Atomicity guarantee:** an `uploads` row exists **only if** all its children exist. No `processing` state and no partial uploads. A crash mid-ingest rolls back to nothing.

---

## 3. Repo layout

```
/
├─ SPEC.md                       ← this file
├─ README.md                     ← written last (§19)
├─ NOTES.md                      ← agent's running log of questions/decisions
├─ problem_statement.md
├─ dataset_incident_log.json     ← answer key (tests only)
├─ data/                         ← the 5 sample CSVs (move them here)
├─ docs/reference_clean.py, docs/golden.json
├─ supabase/
│  ├─ config.toml                ← [functions.ingest] verify_jwt = false (see §11)
│  ├─ migrations/0001_init.sql   ← §10
│  └─ functions/
│     ├─ _shared/pipeline.ts     ← PURE: (text, now) → Result. No I/O, no Deno APIs except std/csv.
│     ├─ _shared/pipeline.test.ts← golden + edge-case fixtures (deno test)
│     ├─ _shared/config.ts       ← all tunable constants (§8.4)
│     ├─ ingest/index.ts         ← HTTP + DB only. Thin.
│     └─ deno.json               ← imports map
└─ web/                          ← Next.js app
   ├─ app/layout.tsx, app/page.tsx (redirect), app/upload/page.tsx,
   │  app/uploads/[id]/page.tsx, app/uploads/[id]/not-found.tsx, app/error.tsx,
   │  app/api/keepalive/route.ts (§16)
   ├─ components/ (upload-dropzone, stats-section, service-table, uptime-bar,
   │  incidents-list, monthly-sla-table, data-quality, logs-filters, logs-table, ui/*)
   └─ lib/ (supabase.ts, params.ts [parse+clamp URL params], format.ts [UTC formatters])
```

Rules: no global state library, no client-side data fetching for reads, no `useEffect` fetches. The URL holds all filter state.

---

## 4. Input contract

The CSV header (column **order may vary**, names are case-insensitive and trimmed):
`service_id, service_name, timestamp, status_code, latency, latency_unit, agent, region`

The intended meaning: each service is checked every 15 minutes by one or more monitoring agents. One row is one observation by one agent.

What the sample files contain (measured, all 5 files):

| File | Rows | Bytes | Span (UTC) | Months touched |
|---|---|---|---|---|
| 9d_seed101 | 4,672 | 350 KB | 2025-05-08 → 05-17 | May |
| 12d_seed505 | 6,230 | 467 KB | 2025-04-10 → 04-22 | Apr |
| 14d_seed202 | 7,269 | 545 KB | 2025-05-19 → 06-02 | **May + Jun** |
| 21d_seed303 | 10,904 | 817 KB | 2025-04-03 → 04-24 | Apr |
| 30d_seed404 | 15,577 | 1.17 MB | 2025-04-06 → 05-06 | **Apr + May** |

**Files overlap in time and in service names, but they are different datasets** (different seeds produce different values for the same service and timestamp). Therefore **every upload is its own dataset**. Never merge uploads into one timeline (§15, E-41).

### 4.1 Data problems found (every one must be handled; counts are in §9)

| # | Problem | Example | Where |
|---|---|---|---|
| D1 | 3 timestamp formats | `2025-05-13T12:45:00Z`, `1748729700` (epoch seconds), `2025-05-13T02:00:00+05:30` | all files: about 1.5% epoch, about 0.7% offset |
| D2 | Non-UTC offset, so the local date differs from the UTC date | `…T02:00:00+05:30` is **the previous UTC day** at 20:30 | all files |
| D3 | Exact duplicate rows | the same line twice | all files |
| D4 | The same check written twice in different formats | `1745064900` and `2025-04-19T12:15:00Z`, same agent | all files |
| D5 | Same-agent duplicate where one copy is missing latency | `(200, 269)` and `(200, "")` | 14d |
| D6 | Two agents observe the same slot | `agent-2` overlaps about 7% of slots, never alone | all files |
| D7 | Mixed latency units | search-api always reports `s` (`0.54`), the others report `ms` | all files |
| D8 | Missing latency | empty string, mostly with status 200, a few with 5xx | 56–186 per file |
| D9 | Negative latency | `-286` | 1 per file |
| D10 | Invalid status code | `999` | 1 per file. In 14d, agent-2 reported `200` for the same slot. |
| D11 | Rows are shuffled | not in time order | all files |
| D12 | CRLF line endings | `\r\n` | all files |
| D13 | Real latency spikes, which are **not** bad data | reports-api at about 3000 ms vs a 650 ms baseline | only inside incidents |
| D14 | Incidents are **intermittent**, not solid runs | `##.#.##.#` (5xx mixed with slow 200s) | every incident |
| D15 | Data crosses calendar-month boundaries | 30d covers Apr + May; 14d covers May + 1 day of June | the SLA is monthly |

Checked and **not** present in the samples (handle them anyway, see §15): BOM, quoted fields, blank lines, gaps in coverage, off-grid timestamps, 4xx codes, empty status, unknown units, mismatched service_id/name, whitespace or case noise.

---

## 5. Cleaning pipeline: rules (stage by stage)

The pipeline is a **pure function**: `runPipeline(bytes: Uint8Array, now: Date): PipelineResult | PipelineError`. It does no I/O, which makes it deterministic and testable. `now` is injected.

### 5.1 File-level checks (fail the whole upload: no DB writes, return 4xx)

Apply these in order. The first failure wins.

| Check | Rule | Error code / HTTP |
|---|---|---|
| Size | `bytes.length > MAX_UPLOAD_BYTES (5 MB)` | `file_too_large` / 413 |
| Empty | 0 bytes, or only whitespace | `file_empty` / 422 |
| Encoding | `new TextDecoder('utf-8', { fatal: true })`, so invalid UTF-8 throws. Binary files (NUL byte present) are rejected. | `not_utf8` / 415 |
| BOM | Strip a leading `﻿`. Also strip zero-width chars (`​-‍⁠`) from the header line. | (fix, not an error) |
| Parse | `@std/csv` parse. A quote error **on the header** fails the file. A quote error on a data row only rejects that row (see 5.2). | `csv_malformed` / 422 |
| Header | Lower-case and trim names. Must contain all 8 required columns. **Duplicate column names: reject.** Extra columns: ignore, and list them in the report. | `missing_columns` (list them) / `duplicate_columns` / 422 |
| Wrong delimiter | If the header parses as a single column containing `;` or `\t` | `wrong_delimiter` with the hint "use comma-separated" / 422 |
| Row cap | More than `MAX_ROWS (100,000)` data rows | `too_many_rows` / 413 |
| Nothing usable | 0 rows end up `counted` | `no_valid_rows` / 422, including the reject summary |
| Mostly garbage | More than 50% of rows `rejected` | **Ingest anyway** and set `report.warnings += 'high_reject_rate'`. The UI shows a red banner. |

### 5.2 Row-level parsing (never throws; every row gets a disposition and flags)

`line` is the 1-based physical CSV line number (the header is line 1). Fully blank lines are skipped (and counted in `report.blank_lines`).

**Disposition** (exactly one per row):
- `counted`: valid, and contributes to SLA math.
- `excluded`: parsed and placed in a slot, but its status is invalid, so it is **kept for audit and not counted**.
- `duplicate`: a worse copy of another row in the same (service, slot, agent).
- `rejected`: cannot be placed in a slot (bad timestamp, missing service, wrong column count).

**Field rules:**

| Field | Rule | Flags emitted |
|---|---|---|
| column count | `!= header length` → `rejected` | `column_count_mismatch` |
| `service_id` | trim. Empty → `rejected`. | `missing_service` |
| `service_name` | trim. Display name = the **most frequent** name for that service_id in the upload. If more than one name is seen, add a report warning. | `service_name_conflict` (report-level) |
| `agent` | trim. Empty → `"unknown"`. | — |
| `region` | trim. Empty → `"unknown"`. | — |
| `timestamp` | Accept exactly these forms (anything else is `rejected`): **(a)** 10-digit epoch seconds; **(b)** 13-digit epoch milliseconds; **(c)** ISO-8601 `YYYY-MM-DDTHH:MM[:SS[.fff]]` followed by `Z`/`z` or `±HH:MM`/`±HHMM` (any offset, including `+05:30`, `+05:45`, `-03:30`); **(d)** the same ISO form with **no offset**, which is **assumed UTC** and flagged. Reject `DD/MM/YYYY`, `MM/DD/YY`, 2-digit years and free text. Validate the fields: hour 00–23 (no `24:00`), minute and second 00–59 (no leap second `:60`), offset ≤ ±14:59, and a real calendar date (no Feb 30). Never trust `Date.parse` alone, because it silently rolls Feb 30 over to Mar 2. Range: `2000-01-01 ≤ t ≤ now + 1 day`, otherwise `rejected`. | `epoch_seconds`, `epoch_millis`, `offset_normalized` (non-zero offset), `naive_assumed_utc`, `bad_timestamp`, `timestamp_out_of_range` |
| slot | `slot = round(epochSeconds / 900) * 900` (nearest 15-minute boundary, UTC). Ties round half up (`Math.round`). | `off_grid_snapped` if `slot ≠ t` |
| `status_code` | trim. Empty → `status = null`, `outcome = down` (no response or timeout counts as down). Exactly 3 digits in 100–599 → valid. 5xx → `down`. 4xx → `up` + flag. 1xx/2xx/3xx → `up`. Anything else (`999`, `abc`, `200.5`, `-1`) → `status = null`, `outcome = null`, **disposition `excluded`**. | `no_response`, `client_error_4xx`, `invalid_status` |
| `latency` + `latency_unit` | Unit: trim and lower-case. Allowed: `ms`, `s`. Value: empty → null. Not a finite number (`NaN`, `Infinity`, `1,234`, `12ms`) → null. Unit `s` → ×1000. Unknown or empty unit → null. After conversion, `< 0` → null. Store `latency_ms` rounded to 3 decimals. **Latency problems never reject a row**, because status alone decides availability. | `latency_missing`, `latency_unparseable`, `latency_unit_unknown`, `latency_seconds_converted`, `latency_negative` |

Keep the **raw strings** of `timestamp`, `status_code`, `latency` and `latency_unit` on every record. The logs view shows them, which is the audit trail.

### 5.3 Dedupe within (service_id, slot, agent)

Group all non-rejected rows by `(service_id, slot, agent)`. Sort each group by:
1. disposition `counted` before `excluded`
2. `latency_ms` non-null before null
3. lower `line` first

The first row stays. **All others become `duplicate`** and get a `duplicate_of` reference to the winner's `line`. If the group contains `counted` rows with **different outcomes**, flag the winner `same_agent_conflict` (never seen in the samples).

This one rule covers D3 (exact copies), D4 (the same check in 2 formats, which collapse to the same slot) and D5 (prefer the copy that has latency).

### 5.4 Slot aggregation (one result per service × 15-minute slot)

Build the **grid** from the **minimum slot to the maximum slot across the whole upload**, step 900 s, the same for every service. For each `(service, slot)`:

| Case | Outcome |
|---|---|
| ≥ 1 `counted` observation | Majority vote over the counted observations (one per agent after dedupe). **A tie goes to `down`** (customer-favorable) and sets `conflict = true`. |
| Rows exist but none are counted (for example, only a `999`) | `unknown` (no reliable observation; excluded from SLA) |
| No rows at all | `missing` (coverage gap; excluded from SLA) |

Slot latency = **median** of the non-null `latency_ms` of its counted observations (for 2 agents, that is their mean). Null if there are none.

**Degraded:** if the outcome is `up` and slot latency `> DEGRADED_MULTIPLIER (3.0) × baseline_ms`, then the outcome becomes `degraded`.
`baseline_ms(service)` = median `latency_ms` of all **counted, `up`** observations of that service in the upload (computed before slotting).
`degraded` counts as **available** for SLA, but it feeds incident detection and shows amber in the UI.

Why degraded exists (evidence, not taste): inside every real incident, the 200 responses are 3–4× slower than baseline (for example, payments goes from 372 ms to 1,200–1,700 ms). Outside incidents, no slot exceeds 3× baseline in any file.

---

## 6. Metric definitions

All metrics are computed over a set of slots *S* for one service:

```
good        = |up| + |degraded|
bad         = |down|
scored      = good + bad                     (unknown + missing are NOT scored)
availability_pct = 100 × good / scored       (null if scored = 0; show "—")
downtime_min     = bad × 15
coverage_pct     = 100 × scored / expected_slots
error_budget_min = (100 − SLA_TARGET)/100 × scored × 15
budget_used_pct  = 100 × downtime_min / error_budget_min   (can exceed 100 %)
p50_ms / p95_ms  = percentile_disc(0.5 / 0.95) over non-null slot latency (nearest rank)
```

**Monthly SLA** (billing view; always the whole upload, never range-filtered):
- Group slots by **UTC calendar month** of `slot_ts`.
- `expected_slots = days_in_month × 96`. `coverage_pct` tells how much of the month the file actually covers.
- `breach = availability_pct < 99.9`.
- Credit tier, modeled on the AWS EC2 SLA ladder (an assumption: the brief gives only the 99.9% threshold):

| Monthly availability | Credit |
|---|---|
| ≥ 99.9 % | 0 % |
| 99.0 % – < 99.9 % | 10 % |
| 95.0 % – < 99.0 % | 30 % |
| < 95.0 % | 100 % |

- If `coverage_pct < 100`, the month is **`provisional`**. The UI must say so (for example, the 14d file's June has 1 day, which is 3.3% coverage, so a 100% credit is not final). We report what the data shows and **never extrapolate**.

**Daily buckets** (uptime bar) use the same formulas per UTC day.

---

## 7. Incident detection

A **bad slot** is `down` or `degraded`. `unknown` and `missing` slots are neither bad nor good, and they do not break a cluster.

```
for each service, walk bad slots in time order:
  start a new cluster if the gap since the previous bad slot is > (INCIDENT_MAX_GAP_SLOTS + 1) × 15 min
keep clusters with ≥ INCIDENT_MIN_BAD_SLOTS bad slots
incident.start = first bad slot
incident.end   = last bad slot + 15 min
duration_min   = (end − start) in minutes
down_slots / degraded_slots = counts inside [start, end)
peak_latency_ms = max slot latency inside the window
```

Constants: `INCIDENT_MAX_GAP_SLOTS = 2` and `INCIDENT_MIN_BAD_SLOTS = 4`.

**Validation against the answer key (all 5 files): 8 of 8 incidents found, 0 false positives, start times exact.** Rules tried and rejected:

| Rule | TP | FP | FN |
|---|---|---|---|
| 5xx only, gap ≤2, min 3 | 8 | 1 | 1 |
| 5xx only, gap ≤3, min 3 | 8 | 3 | 0 |
| 5xx or >3× latency, gap ≤1, min 3 | 8 | 1 | 0 |
| **5xx or >3× latency, gap ≤2, min 4 (chosen)** | **8** | **0** | **0** |

Known differences from the key: some end times are 1 slot earlier, and the 9d reports-api incident ends **45 min later** than the key, because failures continue past the key's window. This is fine and should be stated in the README.

**Overfitting caveat (put this in the README):** the constants were tuned on 5 synthetic files. They live in `config.ts`, and the README must say so.

---

## 8. Output of the pipeline

### 8.1 `PipelineResult` shape

```ts
type Outcome = 'up' | 'degraded' | 'down' | 'unknown' | 'missing';
interface CheckRecord {           // one per CSV data row (incl. rejected)
  line: number; disposition: 'counted'|'excluded'|'duplicate'|'rejected';
  duplicate_of: number | null; flags: string[];
  service_id: string | null; service_name: string | null; agent: string | null; region: string | null;
  slot_ts: string | null;          // ISO UTC, null if rejected
  status_code: number | null; outcome: 'up'|'down'|null; latency_ms: number | null;
  raw_timestamp: string; raw_status: string; raw_latency: string; raw_unit: string;
}
interface SlotResult { service_id; slot_ts; outcome: Outcome; latency_ms: number|null;
  observations: number; conflict: boolean; }
interface Incident { service_id; start_ts; end_ts; duration_min; down_slots; degraded_slots; peak_latency_ms; }
interface Report {                 // stored in uploads.report (jsonb)
  rows_total; blank_lines; dispositions: Record<string,number>; flags: Record<string,number>;
  extra_columns: string[]; warnings: string[]; services: {id,name,baseline_ms}[];
  period_start; period_end; monthly: {service_id, month, availability_pct, coverage_pct,
  breach, credit_pct, provisional}[]; config: {/* the constants used, for reproducibility */};
  duration_ms: number;            // pipeline CPU time, logged
}
```

### 8.2 Missing slots

Do **not** insert `missing` slot rows. Count them in the report as `report.missing_slots[service]`, and derive them in SQL as `expected − present`. In the samples, every service has 100% coverage. Do insert `unknown` slots (they have audit rows).

### 8.3 Determinism

The same bytes always produce the same result. Sort everything you emit. Store `config` in the report.

### 8.4 `config.ts` (the only place constants live)

```ts
export const SLOT_SECONDS = 900;
export const SLA_TARGET = 99.9;
export const CREDIT_TIERS = [{ min: 99.0, credit: 10 }, { min: 95.0, credit: 30 }, { min: -1, credit: 100 }];
export const DEGRADED_MULTIPLIER = 3.0;
export const INCIDENT_MAX_GAP_SLOTS = 2;
export const INCIDENT_MIN_BAD_SLOTS = 4;
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const MAX_ROWS = 100_000;
export const HIGH_REJECT_RATE = 0.5;
export const MIN_TS = Date.UTC(2000, 0, 1);
```

---

## 9. Golden results (the pipeline MUST match `docs/golden.json` exactly)

`deno test` loads each CSV from `data/` with `now = 2026-12-04T00:00:00Z` and asserts equality on every field that `golden.json` contains: dispositions, flag counts, per-service slot outcome counts, availability (3 dp), downtime, baseline, p95, incidents and the monthly table. Extra fields the TS emits (`provisional`, `peak_latency_ms`, `duration_ms`) are not compared, and `duration_ms` is the one non-deterministic field. To regenerate after an **intentional** rule change: `python3 -I docs/reference_clean.py data/*.csv > docs/golden.json`. Note that `golden.json` keys files by basename.

**Dispositions and flags:**

| File | rows | counted | duplicate | excluded | epoch_s | offset_norm | sec→ms | lat_missing | lat_neg | invalid_status |
|---|---|---|---|---|---|---|---|---|---|---|
| 9d | 4,672 | 4,664 | 7 | 1 | 70 | 32 | 924 | 56 | 1 | 1 |
| 12d | 6,230 | 6,219 | 10 | 1 | 93 | 43 | 1,229 | 74 | 1 | 1 |
| 14d | 7,269 | 7,256 | 12 | 1 | 109 | 50 | 1,435 | 87 | 1 | 1 |
| 21d | 10,904 | 10,885 | 18 | 1 | 163 | 76 | 2,151 | 130 | 1 | 1 |
| 30d | 15,577 | 15,551 | 25 | 1 | 233 | 109 | 3,095 | 186 | 1 | 1 |

**Availability over the whole upload (%):**

| File | auth | notify | payments | reports | search |
|---|---|---|---|---|---|
| 9d | 99.537 | 99.653 | 99.537 | 97.569 | 98.958 |
| 12d | 99.479 | 99.740 | 98.872 | 97.656 | 97.569 |
| 14d | 99.628 | 97.619 | 98.958 | 96.503 | 99.479 |
| 21d | 99.802 | 99.851 | 97.718 | 97.321 | 99.156 |
| 30d | 98.993 | 99.722 | 98.819 | 97.153 | 98.993 |

Every service breaches 99.9% in every file. The cause is the background noise of scattered 5xx (worst for reports-api, about 2.5–3.5%). It is **not only incidents**. This is a real finding for the README: "incidents explain the big dips, but chronic flakiness alone breaks the SLA."

**Incidents (UTC):**

| File | Service | Start | End | Min | down / degraded |
|---|---|---|---|---|---|
| 9d | reports | 05-13 16:00 | 18:15 | 135 | 6 / 2 |
| 12d | search | 04-14 12:00 | 17:00 | 300 | 16 / 3 |
| 12d | search | 04-18 12:15 | 13:45 | 90 | 3 / 3 |
| 14d | notify | 05-19 14:45 | 19:30 | 285 | 16 / 1 |
| 14d | notify | 05-25 07:30 | 10:15 | 165 | 8 / 2 |
| 21d | payments | 04-05 09:30 | 15:00 | 330 | 16 / 4 |
| 30d | auth | 04-22 04:00 | 10:15 | 375 | 18 / 4 |
| 30d | reports | 04-09 11:45 | 14:00 | 135 | 7 / 1 |

`unknown` slots (a `999` with no other agent): 9d payments 1, 12d auth 1, 21d search 1, 30d auth 1. In 14d, the 999 slot is resolved by agent-2's `200`, so its outcome is `up`.

If your numbers differ, **your implementation is wrong, not the golden file**, unless you can show that the Python reference violates a rule in §5–§7. In that case, fix both and explain it in `NOTES.md`.

---

## 10. Database schema (`supabase/migrations/0001_init.sql`)

```sql
-- All timestamps are timestamptz (never plain timestamp). Ranges use >= and <, never BETWEEN.
create table public.uploads (
  id            uuid primary key default gen_random_uuid(),
  filename      text not null check (length(filename) between 1 and 255),
  sha256        text not null unique,                 -- idempotency key
  size_bytes    integer not null check (size_bytes > 0),
  period_start  timestamptz not null,
  period_end    timestamptz not null check (period_end > period_start),
  report        jsonb not null,
  created_at    timestamptz not null default now()
);

create table public.check_records (
  id            bigint generated always as identity primary key,
  upload_id     uuid not null references public.uploads(id) on delete cascade,
  line          integer not null,
  disposition   text not null check (disposition in ('counted','excluded','duplicate','rejected')),
  duplicate_of  integer,
  flags         text[] not null default '{}',
  service_id    text, service_name text, agent text, region text,
  slot_ts       timestamptz,
  status_code   smallint check (status_code between 100 and 599),
  outcome       text check (outcome in ('up','down')),
  latency_ms    numeric(12,3) check (latency_ms >= 0),
  raw_timestamp text not null, raw_status text not null, raw_latency text not null, raw_unit text not null,
  unique (upload_id, line)
);
create index check_records_browse on public.check_records (upload_id, slot_ts, service_id);
create index check_records_issues on public.check_records (upload_id) where cardinality(flags) > 0 or disposition <> 'counted';

create table public.slot_results (
  upload_id     uuid not null references public.uploads(id) on delete cascade,
  service_id    text not null,
  slot_ts       timestamptz not null,
  outcome       text not null check (outcome in ('up','degraded','down','unknown')),
  latency_ms    numeric(12,3),
  observations  smallint not null,
  conflict      boolean not null default false,
  primary key (upload_id, service_id, slot_ts)
);

create table public.incidents (
  id            bigint generated always as identity primary key,
  upload_id     uuid not null references public.uploads(id) on delete cascade,
  service_id    text not null,
  start_ts      timestamptz not null,
  end_ts        timestamptz not null check (end_ts > start_ts),
  duration_min  integer not null,
  down_slots    integer not null, degraded_slots integer not null,
  peak_latency_ms numeric(12,3)
);
create index incidents_by_upload on public.incidents (upload_id, start_ts);

-- Security: public read-only. Writes only via the function (service role / DB owner).
do $$ declare t text; begin
  foreach t in array array['uploads','check_records','slot_results','incidents'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
    execute format('grant select on table public.%I to anon, authenticated', t);
    execute format('create policy "public read" on public.%I for select to anon, authenticated using (true)', t);
  end loop; end $$;
```

**Stats RPC** (`dashboard_stats(p_upload uuid, p_from timestamptz, p_to timestamptz) returns jsonb`). Declare it `language sql stable security invoker`, `set search_path = ''`, and grant execute to anon. It returns:
- `services[]`: per service over `[p_from, p_to)`: up/degraded/down/unknown counts, missing (= expected − present), availability_pct, downtime_min, error_budget_min, budget_used_pct, p50, p95 (`percentile_disc`), incident count.
- `days[]`: per service per UTC day: availability_pct, downtime_min, incident_count, worst outcome.
- `incidents[]`: overlapping the range (`start_ts < p_to and end_ts > p_from`).
- `totals`: the KPI strip numbers.

The monthly SLA and the data-quality report come straight from `uploads.report` (whole upload).

Write a SQL test (run via the Supabase MCP `execute_sql`) that `dashboard_stats(<30d upload>, period_start, period_end)` reproduces the golden availability, p95 and incident counts. **TS and SQL must agree**, because both are tested against the same golden file.

---

## 11. Ingest function contract

`POST /functions/v1/ingest?filename=<urlencoded>`, with the body = raw file bytes.

- **Auth:** none (out of scope). `config.toml`: `[functions.ingest] verify_jwt = false`. The new `sb_publishable_…` keys are not JWTs, so verify_jwt would reject them. The function itself is the trust boundary (size cap, validation, parameterized SQL).
- **CORS:** `OPTIONS` → `204` with the headers. **Every response, including errors and 500s, carries the CORS headers**; otherwise the browser hides the real error behind "CORS failed". Headers: `Access-Control-Allow-Origin: <ALLOWED_ORIGIN env, fallback *>`, `Access-Control-Allow-Methods: POST, OPTIONS`, `Access-Control-Allow-Headers: authorization, x-client-info, apikey, content-type`.
- **Method:** anything other than POST or OPTIONS → `405`.
- **Content-Length:** if the header is present and > cap → `413` before reading. Also check `bytes.length` after reading, because the header can lie or be missing.
- **filename:** sanitize it (strip paths, control chars; max 255). Default to `upload.csv`. It is used for display only.
- **Steps:** read the bytes → `sha256` (`crypto.subtle.digest`) → `SELECT id FROM uploads WHERE sha256 = $1`. If found → `200 {duplicate:true, upload_id}`. Then run the pipeline (errors → 4xx JSON), then **one transaction** (`sql.begin`): insert the upload, then `check_records` in batches of 2,000 (`sql(rows)` multi-row insert), `slot_results` in batches, then incidents. Commit, then `201`.
- **Race:** two identical uploads at once. The second transaction hits unique-violation `23505` on `sha256`. Catch it, re-select, and return `200 {duplicate:true}`.
- **DB connection:** `postgres(Deno.env.get('SUPABASE_DB_URL'), { prepare: false, max: 1 })`. Create it once per isolate, outside the handler. Verify that `SUPABASE_DB_URL` exists with `supabase secrets list`; if not, set it from the dashboard's pooler connection string (transaction mode, port 6543).
- **Response JSON:** success → `{ upload_id, duplicate, report }`. Error → `{ error: { code, message, details? } }`, where `message` is human-readable and `details` is, for example, the list of missing columns. Never leak stack traces or SQL text. Log them with `console.error` instead.
- **Logging:** one structured line per request: `{filename, size, sha256[:12], rows, counted, ms_parse, ms_db, status}`.
- **Budget:** CPU for the 30d file must stay well under 2 s. Measure it and record the number in the README. If a 5 MB synthetic file exceeds about 1.5 s CPU, lower `MAX_UPLOAD_BYTES` and document why.

| Code | HTTP | When |
|---|---|---|
| `method_not_allowed` | 405 | not POST/OPTIONS |
| `file_too_large` / `too_many_rows` | 413 | caps |
| `not_utf8` | 415 | invalid encoding or binary |
| `file_empty`, `csv_malformed`, `missing_columns`, `duplicate_columns`, `wrong_delimiter`, `no_valid_rows` | 422 | §5.1 |
| `db_unavailable` | 503 | connection or timeout. Includes "try again in a minute" (Supabase may be waking from pause). |
| `internal` | 500 | anything else. The transaction is rolled back. |

---

## 12. Dashboard data access (Next.js)

- `lib/supabase.ts`: `createClient(URL, PUBLISHABLE_KEY, { auth: { persistSession: false } })`, **server-only** (`import 'server-only'`).
- Pages are dynamic: `export const dynamic = 'force-dynamic'`, so there is no stale cache after an upload.
- `lib/params.ts` parses `searchParams` **defensively**. Anything invalid falls back to a default and never throws:

| Param | Values | Default | Rules |
|---|---|---|---|
| `mode` | `day` \| `range` | `range` | — |
| `from`, `to` | `YYYY-MM-DD` (UTC date) | full upload period | Regex plus a real-date check. **Clamp** to the upload period. If `from > to`, **swap** them. `mode=day` → `to = from`. The query window is `[from 00:00Z, to+1d 00:00Z)`. |
| `service` | a service_id in the upload | all | an unknown value → all |
| `outcome` | `all` \| `up` \| `down` \| `slow` \| `invalid` | `all` | Row-level, on the record itself (logs show records, not slots). `up`/`down` = the record's `outcome`. `slow` = `latency_ms > DEGRADED_MULTIPLIER × baseline_ms` of its service (baselines come from `uploads.report.services`; build an `or(...)` filter, one clause per service). `invalid` = `disposition = 'excluded'`. The UI labels them "OK", "Error", "Slow" and "Invalid status". |
| `flag` | one flag name from §5.2 | none | `flags @> '{<flag>}'`. An unknown flag name is ignored. Set by the data-quality panel's "Show rows". |
| `issues` | `1` | off | only rows with flags, or a disposition other than counted |
| `view` | `counted` \| `all` | `counted` | `all` includes duplicate/excluded/rejected rows (rejected rows have no slot_ts, so they appear in a "Rejected rows" group, unaffected by the date filter) |
| `sort` | `asc` \| `desc` | `asc` | by `slot_ts`, then `service_id`, then `line` (stable order) |
| `page` | integer ≥ 1 | 1 | clamp to last page; page size 50 |

- Logs query: `.select('…', { count: 'exact' })`, plus filters, `.order(...)` and `.range()`. Counting is fine at this size; note the ceiling in the code (`// ponytail: exact count, switch to estimated beyond ~1M rows`).
- Stats and logs are independent server components inside `<Suspense>`, each with a fixed-size skeleton, so they don't block each other.

---

## 13. UI / UX spec

### 13.1 Routes and screens

- `/`: redirect to the newest upload's dashboard, or to `/upload` if there are none.
- `/upload`: a centered card (max-width 560 px).
  - The dropzone accepts click, drag & drop and keyboard (Enter/Space opens the picker). `accept=".csv,text/csv"`.
  - **Client pre-checks** (instant, before upload): extension `.csv` (also allow a missing MIME type, because Windows sends an empty or `application/vnd.ms-excel` type), size > 0, size ≤ 5 MB, and reading the first line with `file.slice(0, 4096).text()` to confirm the 8 columns. Show inline errors under the dropzone, not toasts.
  - States: `idle → dragging → selected (name, size, "~N rows") → uploading (progress %) → processing ("Cleaning & scoring…") → success | error`. Use **XHR** for upload progress (`fetch` has no upload progress). The client timeout is 90 s, then an error with retry.
  - **Success card:** "Ingested 15,577 rows → 15,551 counted · 25 duplicates removed · 1 invalid status · 186 missing latencies…" (a compact list of non-zero flags), plus a primary "Open dashboard" button. If `duplicate:true`: "This exact file was already uploaded on {date}" → "Open existing dashboard".
  - **Error card:** the human message from the function, details (for example, the missing columns), and a "Choose another file" button. Never a raw stack trace.
  - Disable the button while uploading. The label changes without layout shift (fixed min-width).
  - Show a list of previous uploads under the card (filename, period, rows, uploaded at). Each one links to its dashboard.
- `/uploads/[id]`: the dashboard. An unknown id or bad UUID → `not-found.tsx` ("Upload not found", link to upload).

### 13.2 Dashboard layout (desktop ≥ 1024 px, container max-width 1280 px, 24 px gutters)

```
┌ Header ─────────────────────────────────────────────────────────────────────┐
│ ● SLA Monitor   [Upload ▾ 30d_seed404.csv · Apr 6 – May 5, 2025]  [+ Upload]│
├ Filters bar (sticky, applies to BOTH sections) ─────────────────────────────┤
│ [Day | Range]  [2025-04-06] – [2025-05-05]  [Service ▾] · times in UTC       │
├ Stats section (collapsible) ────────────────────────────────────────────────┤
│ ▾ Overview   collapsed summary: "5/5 services breaching · 2 incidents · …"  │
│ KPI strip (30d example): Breaching SLA 5/5 │ Worst 97.15% reports │          │
│            Downtime 45h 30m │ Incidents 2 │ Rows fixed or dropped (count)    │
│ Service health table (one row per service):                                  │
│  service │ uptime bar (1 segment/day) │ avail % │ budget used │ downtime │   │
│          │ incidents │ p50 / p95 │                                           │
│ ┌ Incidents (in range) ─────────┐ ┌ Monthly SLA (billing, whole upload) ──┐  │
│ │ svc · start → end · 6h15m ·   │ │ service × month: avail, coverage,     │  │
│ │ 18 down / 4 slow  [View logs] │ │ breach, credit tier, "provisional"    │  │
│ └───────────────────────────────┘ └───────────────────────────────────────┘  │
│ ┌ Data quality (whole upload) ──────────────────────────────────────────────┐│
│ │ rows → counted / duplicate / excluded / rejected; each flag with a count, ││
│ │ a one-line plain-English explanation and [Show rows] (sets issues filter) ││
│ └───────────────────────────────────────────────────────────────────────────┘│
├ Logs ───────────────────────────────────────────────────────────────────────┤
│ [View: Counted | All rows]  [Outcome ▾]  [☐ Only rows with issues]  4,672 rows│
│ Time (UTC) │ Service │ Status │ Latency │ Agent │ Region │ Notes              │
│ … 50 rows … (click a row → expands: raw timestamp/status/latency/unit, line #)│
│ Showing 1–50 of 4,672      [‹ Prev] Page 1 of 94 [Next ›]                   │
└─────────────────────────────────────────────────────────────────────────────┘
```

**Why these stats (put in the README):**
- **On-call** asks: *Which service is hurting, when did it break, and is it still flaky?* → the service health table, uptime bars, the incidents list with start/end/duration and a jump to the logs, and p95 latency (degradation shows up before errors do).
- **Billing/support** asks: *Did we breach, in which month, and how much credit?* → the monthly SLA table with credit tiers and **coverage/provisional** markers (a 1-day month must never trigger a final credit silently).
- **Everyone** asks: *Can I trust these numbers?* → the data-quality panel. The brief says "the data itself decides the outcome", so we show exactly what the pipeline changed.
- **Not shown on purpose:** "current status" (the data is historical), MTBF (too few incidents to mean anything), per-agent stats (agent-2 is only a 7% overlap). Mention these in the README.

**Interactions that link the sections:**
- Clicking an uptime-bar day sets `mode=day&from=to=<day>&service=<svc>`, which filters the logs below and scrolls to them.
- An incident's "View logs" sets `mode=range` over the incident window and `service`.
- A data-quality flag's "Show rows" sets `view=all&flag=<flag>` (§12).
- The filters bar drives both stats (range) and logs. Label the monthly SLA and data quality "whole upload" so nobody expects them to change.

**Collapse behaviour:** the stats section is expanded by default. The state persists in `localStorage` (`stats-collapsed`). **When collapsed, keep a one-line summary visible** (breaching count, incidents, rows fixed) so collapsing never hides the headline. Read localStorage after mount, with no SSR flash: render expanded, then collapse **without animation** on the first paint (`data-instant`).

**Uptime bar:** one segment per UTC day in the range. With more than 45 days, use one segment per week and say so. Color = the day's availability: 100% → ok; ≥ 99.9 → ok; ≥ 99 → warn; < 99 → bad; no scored slots → nodata. Every segment is a `<button>` with `aria-label="Apr 22: 92.7% available, 6h 15m down, 1 incident"` and the same text in a tooltip. Fixed height 28 px, 2 px gaps, `flex: 1` widths.

**Logs table details:**
- Use semantic `<table>`, a sticky `<thead>`, `table-layout: fixed`, and explicit column widths, so filtering never jiggles the layout.
- Time: `2025-04-22 04:15` in mono/tabular-nums with a `UTC` label in the header. Tooltip: the user's local time. Format on the **server** with `timeZone: 'UTC'` to avoid hydration mismatches.
- Status: a badge (`200` neutral, `5xx` red, `4xx` amber, `—` for no response, `999` struck-through grey with the "invalid" label).
- Latency: right-aligned and tabular, e.g. `1,639 ms`. Null → `—` with a tooltip giving the reason ("missing", "negative value -286 dropped"). Converted values get a subtle `s→ms` chip.
- Notes: up to 2 flag chips plus `+N`. The full list is in the expanded row. Chip text is plain English ("Epoch timestamp", "Timezone +05:30 → UTC", "Duplicate of line 812").
- Disposition other than counted: the row is dimmed to 60% opacity with a left label ("duplicate", "excluded", "rejected").
- Pending navigation (`useTransition`): the table goes to `opacity: .6` after 150 ms. No skeleton flash on filter changes.
- **Empty result:** "No checks for search-api on 2025-04-30." plus a "Clear filters" button. Never an empty table body.
- Long text (a 200-char service id from a hostile file): `min-width: 0`, `overflow-wrap: anywhere` in the expanded view, and single-line truncation with `title` in cells. **Never truncate numbers or dates.**

### 13.3 Responsive
- **≥ 1024:** the layout above.
- **640–1023:** the incidents and monthly cards stack. The table scrolls horizontally with a sticky first column.
- **< 640 (test at 375 px):** the filters wrap into 2 rows. The KPI strip becomes a 2-column grid. The service table becomes cards (service name, availability, uptime bar). Inputs use `font-size: 16px` (prevents iOS zoom). Touch targets are ≥ 44 px.
- Use `100dvh`, never `100vh`.

### 13.4 Loading, empty and error states (every one designed, none default)

| Situation | UI |
|---|---|
| No uploads exist | `/` → `/upload`, with the copy "Upload a monitoring CSV to get started" |
| Stats loading | A skeleton with the exact final dimensions (KPI strip 72 px, rows 44 px) |
| Range has no scored slots | Availability `—` with the tooltip "No checks in this range" |
| Supabase paused or unreachable | `error.tsx`: "Database is waking up or unavailable. Free-tier projects pause after inactivity." plus a **Retry** button (`reset()`) |
| Upload not found | `not-found.tsx` |
| Invalid URL params | Silently normalized (§12). The URL is rewritten with `router.replace`, so a shared link stays clean. |
| `high_reject_rate` warning | A red banner at the top of the dashboard: "62% of rows were rejected — results may not be representative" plus "Show rejected rows" |
| Provisional month | An amber `Provisional · 3% of month observed` badge in the monthly table |

---

## 14. Design system (background `#161616`)

Principles: dark, quiet, information-dense, and fast. Color carries **status only**. Chrome stays neutral. Inspired by Linear, Vercel and Grafana, but quieter.

### 14.1 Tokens (`globals.css`, Tailwind v4 `@theme`)

```css
:root {
  color-scheme: dark;                 /* native date inputs, scrollbars go dark */
  --bg:          #161616;             /* page background (required) */
  --surface-1:   #1c1c1c;             /* cards, table header */
  --surface-2:   #232323;             /* hover, inputs, pressed */
  --surface-3:   #2b2b2b;             /* popovers, tooltips */
  --border:      #2a2a2a;             /* hairlines */
  --border-strong:#3a3a3a;            /* inputs, focus-adjacent */
  --text-1:      #ededed;             /* primary   (≈15.3:1 on bg) */
  --text-2:      #a3a3a3;             /* secondary (≈7.2:1)       */
  --text-3:      #8a8a8a;             /* tertiary  (≈5.2:1, AA) — never darker for text */
  --ok:          #4ade80;  --ok-bg:   rgb(74 222 128 / 0.12);
  --warn:        #fbbf24;  --warn-bg: rgb(251 191 36 / 0.12);
  --bad:         #f87171;  --bad-bg:  rgb(248 113 113 / 0.12);
  --nodata:      #3a3a3a;
  --focus:       #60a5fa;
  --radius-sm: 6px; --radius-md: 8px; --radius-lg: 12px;
  --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
}
html, body { background: var(--bg); color: var(--text-1); }
```

- **Primary button:** bg `--text-1`, text `#161616`. **Secondary:** bg `--surface-2`, border `--border-strong`. No brand color is needed.
- **Status is never conveyed by color alone.** Always pair it with a text label or icon (`Down`, `Slow`, `Up`) for color-blind users. The red, amber and green are distinguishable in luminance as well as hue.
- **Elevation** uses surfaces and borders, not shadows. On a dark background, shadows are invisible; use 1 px `--border` instead.
- Theme color meta: `<meta name="theme-color" content="#161616">`.

### 14.2 Typography
- **Geist Sans** for UI and **Geist Mono** for timestamps, IDs and raw values (via `next/font`, so there is no layout shift).
- Scale: page title 20 px/600, `letter-spacing: -0.02em`; section title 14 px/600; body 14 px/1.5; table 13 px/20 px; meta and labels 12 px `--text-2` (sentence case, no all-caps).
- **`font-variant-numeric: tabular-nums` on every number** (KPIs, table cells, pagination) so digits don't jitter.
- Format numbers with `Intl.NumberFormat('en-US')` (`15,577`), percentages to 2 dp in the UI (3 dp in tooltips), and durations as `6h 15m`. Use `Intl.PluralRules` for "1 incident" vs "2 incidents".
- Dates are always absolute and always UTC: `Apr 22, 2025 04:15 UTC`. **Never** relative ("8 months ago") for historical data.

### 14.3 Spacing and layout
- A 4 px base scale (4/8/12/16/24/32/48). Cards: 16 px padding, `--radius-md`, 1 px `--border`, bg `--surface-1`. Section gap: 24 px.
- Use `min-width: 0` on flex and grid children holding text, and `flex-shrink: 0` on icons and badges.

### 14.4 Motion (from Emil Kowalski's skills; apply exactly)

The decision rule is **frequency**. Things done 100+ times a day, and keyboard actions, get **no** animation. Occasional actions get a short standard animation. Data **never** animates.

| Element | Spec |
|---|---|
| Stats collapse/expand | Height + opacity. **200 ms `var(--ease-out)`** to open, **150 ms** to close (exit is faster than enter). Use the measured height (Radix `--radix-collapsible-content-height`), never `height: auto`. `overflow: hidden`. The chevron rotates 180° in 200 ms. |
| Buttons | `transition: transform 160ms var(--ease-out)`; `:active { transform: scale(0.97) }` |
| Select / dropdown | 150–200 ms `var(--ease-out)`, from `scale(0.95)` + `opacity: 0`, `transform-origin: var(--radix-select-content-transform-origin)` (it grows from the trigger) |
| Tooltip | 125 ms `var(--ease-out)`, from `scale(0.97)` + opacity. `delayDuration = 300`, and later tooltips show instantly (`skipDelayDuration`). |
| Hover states | Color/background only, ≤ 150 ms `ease`, and **only inside `@media (hover: hover) and (pointer: fine)`** |
| Dropzone drag-over | Border and background color, 150 ms |
| Upload progress | `transform: scaleX()` with `transform-origin: left`, `linear` |
| Toasts | `sonner` with `theme="dark"` (the default is light, so set it), `position="bottom-right"`. Use toasts only for confirmations ("Link copied"), never for validation errors. |
| Logs rows, filter changes, KPI numbers, uptime bars, page load | **No animation.** No stagger, no count-up, no fade-in. |

Never: `transition: all`, `scale(0)` entrances, `ease-in` on UI, animating `width/height/top/left` (the collapse is the one allowed exception), or UI animations longer than 300 ms.

`@media (prefers-reduced-motion: reduce)`: the collapse becomes opacity-only (no height animation, instant size), the button scale is removed and the chevron rotation is instant.

### 14.5 Accessibility checklist (WCAG 2.2 AA)
- Text contrast is ≥ 4.5:1 (all text tokens pass on `#161616` and `#1c1c1c`). UI component boundaries are ≥ 3:1.
- Focus: `:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px }` on **every** interactive element. Never `outline: none` without a replacement.
- The collapse trigger is a `<button aria-expanded aria-controls>`. The logs table has `<caption class="sr-only">`, `scope="col"`, and `aria-sort` on the time column.
- An `aria-live="polite"` region announces "Showing 50 of 4,672 checks" after filtering and "Upload complete: 15,551 rows counted" after an upload.
- Every input has a visible `<label>`. The date inputs are native `<input type="date">` (rung 4: native platform feature), with `min`/`max` set to the upload period.
- Everything is reachable by keyboard: dropzone (Enter/Space), uptime segments (Tab, Enter), row expansion (Enter).
- Page `<title>`s: "Upload · SLA Monitor", "30d_seed404.csv · SLA Monitor".

---

## 15. Edge cases and failure modes (exhaustive matrix)

Each row has an ID. Tests reference the IDs. ✅ = present in the samples (golden-tested). 🧪 = write a fixture test.

### File / transport
| ID | Scenario | Expected behaviour |
|---|---|---|
| E-01 🧪 | 0-byte file | 422 `file_empty` |
| E-02 🧪 | Header only | 422 `no_valid_rows` |
| E-03 🧪 | 6 MB file | Client blocks it before upload. If forced, 413 `file_too_large`. |
| E-04 🧪 | `.xlsx` renamed to `.csv` (binary) | 415 `not_utf8` |
| E-05 🧪 | UTF-8 BOM | Parses normally; the header matches |
| E-06 🧪 | UTF-16 file | 415 `not_utf8` (message: "Save as UTF-8 CSV") |
| E-07 🧪 | Semicolon-delimited (European Excel) | 422 `wrong_delimiter` with a hint |
| E-08 🧪 | Columns in a different order | Works (mapped by name) |
| E-09 🧪 | Header `Service_ID ` (case, spaces) | Works |
| E-10 🧪 | Missing `latency_unit` column | 422 `missing_columns: ["latency_unit"]` |
| E-11 🧪 | Duplicate `latency` column | 422 `duplicate_columns` |
| E-12 🧪 | Extra column `notes` | Ignored; `report.extra_columns=["notes"]` |
| E-13 ✅ | CRLF endings | Works |
| E-14 🧪 | LF-only, CR-only, mixed | Works |
| E-15 🧪 | No trailing newline | Works |
| E-16 🧪 | Blank lines, whitespace-only lines | Skipped and counted |
| E-17 🧪 | Quoted field with a comma or newline (`"agent, 1"`) | Parsed as one field |
| E-18 🧪 | Unbalanced quote on a row | That row is `rejected` (`column_count_mismatch` or a parse flag); the others survive |
| E-19 🧪 | A row with 7 or 9 fields | `rejected` `column_count_mismatch` |
| E-20 🧪 | Same file uploaded twice | 200 `duplicate:true`, with the existing upload id. No new rows. |
| E-21 🧪 | Same file uploaded twice **concurrently** | Exactly one upload row (unique sha256 plus a 23505 catch) |
| E-22 🧪 | Same data, different filename | Duplicate (the hash covers content, not name) |
| E-23 🧪 | Same rows reordered (different hash) | A new upload. That is acceptable, and the README says the identity is the byte hash. |
| E-24 | Network drops mid-upload | XHR `onerror`/timeout → error card with Retry. The server got nothing, or rolled back. |
| E-25 | Function cold start, slow | The "Processing…" state has no timeout under 90 s |
| E-26 | DB paused or unreachable during ingest | 503 `db_unavailable`, with the message "try again in a minute" |
| E-27 🧪 | 100,001 rows | 413 `too_many_rows` |
| E-28 🧪 | Formula-injection values (`=HYPERLINK(...)`) in agent | Stored as text and rendered as text (React escapes it). We don't export CSV, so there is no injection path. |
| E-29 🧪 | 10 KB-long service_id | Stored. The UI truncates with a title. (Optionally cap at 200 chars and flag `value_truncated`.) |

### Timestamps
| ID | Scenario | Expected |
|---|---|---|
| E-30 ✅ | `…Z` | UTC |
| E-31 ✅ | 10-digit epoch | UTC, flag `epoch_seconds` |
| E-32 🧪 | 13-digit epoch ms | UTC, flag `epoch_millis` |
| E-33 ✅ | `+05:30` | Converted; the **UTC date can change** (02:00+05:30 → 20:30Z the previous day) |
| E-34 🧪 | `+05:45`, `-03:30`, `+0530` | Converted |
| E-35 🧪 | No offset `2025-05-01T10:00:00` | Assumed UTC, flag `naive_assumed_utc` |
| E-36 🧪 | `05/13/2025 10:00`, `2025-13-01T…`, `2025-02-30T…`, `24:00` | `rejected` `bad_timestamp` |
| E-37 🧪 | Year 1970 / epoch `0` / year 2099 | `rejected` `timestamp_out_of_range` |
| E-38 🧪 | 9- or 11-digit number | `rejected` `bad_timestamp` |
| E-39 🧪 | Off-grid times | Snap to the **nearest** slot; an exact half rounds **up** (`Math.round`). `10:07:29` → 10:00, `10:07:30` → 10:15, `10:22:30` → 10:30. Flag `off_grid_snapped`. (The Python reference uses `floor(x+0.5)`, because Python's `round()` rounds halves to even, which would disagree.) |
| E-40 🧪 | Fractional seconds `.123Z` | Accepted, snapped, flagged |
| E-40b 🧪 | `24:00:00`, `23:59:60` (leap second), `10:60`, offset `+15:00` | `rejected` `bad_timestamp` (hour 00–23, minute/second 00–59, offset ≤ ±14:59) |
| E-41 ✅ | Two uploads overlapping in time | Separate datasets; the dashboard is always scoped to one upload |

### Status / latency
| ID | Scenario | Expected |
|---|---|---|
| E-50 ✅ | `999` | `excluded`, `invalid_status`; the slot falls back to other agents, otherwise `unknown` |
| E-51 🧪 | Empty status | `down`, `no_response` |
| E-52 🧪 | `404`, `429` | `up`, `client_error_4xx` |
| E-53 🧪 | `302` | `up` |
| E-54 🧪 | `200.0`, ` 200 `, `abc`, `-1`, `1000` | ` 200 ` is valid after trim; the others are `invalid_status` |
| E-55 ✅ | Unit `s` | ×1000 |
| E-56 🧪 | Unit `MS`, ` ms ` | Valid after trim and lower-case |
| E-57 🧪 | Unit `us`, empty | latency null, `latency_unit_unknown`; the row is still counted |
| E-58 ✅ | Empty latency | null, `latency_missing`; still counted |
| E-59 ✅ | Negative latency | null, `latency_negative` |
| E-60 🧪 | `NaN`, `Infinity`, `1,234`, `12ms` | null, `latency_unparseable` |
| E-61 🧪 | `0` latency | Kept as 0 (it is valid) |
| E-62 ✅ | A 3000 ms spike on a 200 | Kept. The slot becomes `degraded`. Never "cleaned away". |

### Duplicates / agents
| ID | Scenario | Expected |
|---|---|---|
| E-70 ✅ | An exact duplicate line | The second is `duplicate` |
| E-71 ✅ | The same check in ISO + epoch | Collapses to one slot → `duplicate` |
| E-72 ✅ | A same-agent duplicate, one missing latency | Keep the one with latency |
| E-73 ✅ | Agent-1 and agent-2 agree | One slot, 2 observations, median latency |
| E-74 🧪 | Agent-1 `503`, agent-2 `200` | Tie → `down`, `conflict=true`, counted in the report |
| E-75 🧪 | 3 agents: 2 up, 1 down | `up`, `conflict=true` |
| E-76 ✅ | Agent-1 `999`, agent-2 `200` | `up` (only agent-2 counts) |
| E-77 🧪 | Same agent, same slot, `200` and `503` | Winner by the sort rule; flag `same_agent_conflict` |

### Coverage / SLA math
| ID | Scenario | Expected |
|---|---|---|
| E-80 🧪 | A 2-hour gap with no rows | 8 `missing` slots; coverage < 100%; **not** counted as downtime (assumption in the README) |
| E-81 🧪 | A service that appears only in week 2 | Its earlier grid slots are `missing`; availability is over scored slots only |
| E-82 ✅ | Data crosses a month boundary | Two monthly rows, each with its own coverage |
| E-83 ✅ | A month with 1 day of data | `provisional`; the credit is shown but marked provisional |
| E-84 🧪 | A service with 100% `unknown` | availability `—`, no breach claim, a report warning |
| E-85 🧪 | 0 downtime | availability 100.000%, budget used 0% |
| E-86 🧪 | Exactly 99.9% | **Not** a breach (`< 99.9` is a breach) |
| E-87 🧪 | A service_id with 2 names | Display the most frequent name; report warning |
| E-88 🧪 | A single-slot upload | Works: grid of 1, no incidents |
| E-89 🧪 | An incident spanning midnight or a month boundary | One incident; it appears in both days' bars |

### Dashboard
| ID | Scenario | Expected |
|---|---|---|
| E-90 | `?from=garbage&page=-5` | Normalized to defaults, URL rewritten |
| E-91 | `from > to` | Swapped |
| E-92 | A range outside the upload period | Clamped |
| E-93 | A filter with 0 rows | Empty state + Clear filters |
| E-94 | `page` beyond the last page | Clamped to the last page |
| E-95 | A bad UUID or unknown upload | 404 page |
| E-96 | The browser's local timezone is IST or PST | Everything is still shown in UTC with a "UTC" label; local time only in tooltips |
| E-97 | A JS-disabled first paint | The stats and logs are server-rendered, so the content is readable |
| E-98 | The DB is paused when the dashboard opens | `error.tsx` with Retry |
| E-99 | A double-click on Upload | The button is disabled after the first click |

---

## 16. Security, ops, free-tier realities

- **Secrets:** the service role key and DB URL exist **only** as Supabase function secrets. Next.js gets only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (public by design; RLS is read-only). `.env.local` is gitignored, and `.env.example` is committed.
- **Write path:** only the function writes (the DB owner connection bypasses RLS). `anon` has `select` only. Verify it: `insert` with the publishable key must fail (a test in `NOTES.md`).
- **Abuse:** with no auth, anyone with the URL can upload. Mitigations: the 5 MB / 100k-row caps and sha256 dedupe. The README says rate limiting and auth were out of scope.
- **SQL:** parameterized only (postgres.js tagged templates). Never string-concatenate.
- **XSS:** React escaping only. No `dangerouslySetInnerHTML` anywhere.
- **Supabase pause after 7 days idle:** add `web/app/api/keepalive/route.ts` (selects 1 row) plus a **Vercel Cron** in `vercel.json` (`"crons":[{"path":"/api/keepalive","schedule":"0 9 * * *"}]`). Hobby allows daily crons. This is not CI, so it is allowed. The README still documents "last verified live: <date>" and how to unpause and redeploy.
- **Storage growth:** about 6 MB per 30-day upload, against 500 MB → roughly 80 uploads. That is fine; note it in the README. (A delete-upload button is out of scope; `on delete cascade` makes it trivial later.)

---

## 17. Testing (smallest set that proves correctness)

1. **`deno test supabase/functions/_shared/`**:
   - A golden test: the 5 sample files vs `docs/golden.json` (exact).
   - An answer-key test: detected incidents overlap every entry in `dataset_incident_log.json`, with 0 extras.
   - Edge fixtures: one small inline CSV string per 🧪 row in §15 (E-01…E-89), asserting disposition, flags and outcome.
2. **SQL check:** `dashboard_stats` on the uploaded 30d file equals golden availability, p95 and incident count.
3. **Live smoke script** `scripts/smoke.sh` (curl): upload each sample (expect 201) → re-upload (expect 200 duplicate) → empty file (422) → binary (415) → OPTIONS (204 + CORS headers) → GET method (405).
4. **Manual UI pass** (write the results in `NOTES.md`): at 375 px and 1440 px, keyboard-only, `prefers-reduced-motion`, 200% zoom, and a paused-DB simulation (wrong URL in `.env`).

Install Deno with `brew install deno` if it is missing.

---

## 18. Build order (commit after every step; small conventional commits)

The approach is a **walking skeleton first, then depth**. Get one row flowing browser → function → DB → page on real cloud infrastructure early, because that is where the surprises are (CORS, body limits, connection strings).

| Phase | Work | Done when |
|---|---|---|
| P0 | `git init`, move CSVs to `data/`, `.gitignore`, scaffold `web/` (create-next-app, TS, Tailwind, ESLint), shadcn init, `supabase init` | `pnpm dev` shows a page on `#161616` |
| P1 **[INFRA]** | Create the Supabase project (Free; region near the user, e.g. `ap-south-1`), apply `0001_init.sql`, deploy a hello-world `ingest` that inserts 1 dummy upload; deploy `web/` to Vercel with env vars | A curl to the live function writes a row; the live Vercel page reads it |
| P2 | `pipeline.ts` + `config.ts` + tests | **Golden test passes exactly**; all 🧪 fixtures pass |
| P3 | Real `ingest/index.ts` (§11) + `smoke.sh` | The smoke script is green against the live function; the 5 samples are ingested |
| P4 | `/upload` page (§13.1) | Upload each sample through the UI; duplicate and error states are verified |
| P5 | `dashboard_stats` RPC + SQL check | Matches the golden numbers |
| P6 | Dashboard: filters bar, logs table, URL state (§12, §13.2) | E-90…E-99 behave |
| P7 | Stats section: KPIs, service table, uptime bars, incidents, monthly SLA, data quality, collapse | The cross-links work (bar → logs, incident → logs, flag → logs) |
| P8 | Polish: states (§13.4), motion (§14.4), a11y (§14.5), responsive (§13.3) | The manual UI pass is recorded in `NOTES.md` |
| P9 | Keep-alive cron, README (§19), final deploy, verify live URLs | Every README section is present; the live URL works in a private window |

If the agent has no cloud access when it reaches P1, it should build P2 first (it's pure and needs no cloud), stub the env vars, and leave a `NOTES.md` entry "**BLOCKED: need Supabase + Vercel access**". The orchestrator (Claude, with MCP) will run the [INFRA] steps.

---

## 19. README outline (required by the brief, so write it in your own words)

1. **What it is** (2 lines), plus the **live URL**, plus "last verified live: <date>".
2. **Architecture:** the diagram from §2. For each piece, why it was chosen and why the alternatives were rejected (§1 table, short).
3. **Data findings:** every item in §4.1, with counts per file (§9) and the handling rule. Include the insight that chronic 5xx noise alone breaks 99.9%, and the incident latency signature that motivated `degraded`.
4. **Assumptions:** UTC everywhere; 5xx and no-response = down; 4xx = up; invalid status excluded; tie → down; degraded counts as up for the SLA; missing slots excluded from the denominator (coverage shown instead); credit tiers modeled on AWS; monthly SLA per UTC calendar month, provisional when partial; each upload is its own dataset; identity = byte hash; why these stats were chosen and what was left out.
5. **Incident detection:** the rule, the constants, the validation table (§7), and the overfitting caveat.
6. **Run locally / redeploy:** env vars, `supabase db push`, `supabase functions deploy ingest --no-verify-jwt`, `pnpm --dir web dev`, `vercel --prod`, `deno test`, `scripts/smoke.sh`, and how to unpause Supabase.
7. **Limits measured:** CPU ms for the 30d file, max file size tested.
8. **With more time:** raw-file archive in Supabase Storage plus a reprocess button; streaming parse for big files; auth and per-tenant data; anomaly baselines per hour of day; per-agent health (detecting a broken agent); alerting; delete upload; property-based tests for the parser; request-based SLA if request counts existed.

---

## 20. Out of scope (do NOT build)

Auth or user accounts, multi-tenancy, CI pipelines (GitHub Actions etc.; the Vercel cron is a runtime feature, not CI), CSV export, editing data, real-time updates, dark/light toggle (dark only), i18n, a charting library, a global state library.

---

## 21. Research sources

- Assignment: `problem_statement.md`. Answer key: `dataset_incident_log.json`.
- AWS EC2 SLA (monthly uptime %, 10/30/100% credit ladder, monthly cycle): aws.amazon.com/compute/sla
- Google SRE book, "Embracing Risk" (time-based vs request-based availability; error budgets): sre.google/sre-book/embracing-risk
- Uptime Kuma #8114 (duplicate heartbeats inflate or deflate uptime → dedupe per interval, keep one), #7458 (daily-bucket UTC rollover artefacts), PRs #7234/#7235 (missing time buckets): github.com/louislam/uptime-kuma
- Gatus (failure-threshold 3 / success-threshold 2 for incidents; status conditions): github.com/TwiN/gatus
- RFC 4180 (CSV: CRLF, quoting, optional trailing newline): rfc-editor.org/rfc/rfc4180
- "Falsehoods programmers believe about time" 1 and 2 (offsets, naive times, bounds, ordering): infiniteundo.com
- PostgreSQL "Don't Do This" (timestamptz; no BETWEEN on timestamps; identity, not serial; text, not varchar(n)): wiki.postgresql.org/wiki/Don't_Do_This
- PapaParse docs and issues (#372/#840 BOM, #917 zero-width space, duplicate headers renamed silently), which explain why we use std/csv and strip the BOM ourselves
- Supabase docs: Edge Function limits, CORS, RLS (revoke default grants; a secret key bypasses RLS only without a user JWT), pricing (pause after 7 days)
- Vercel docs: function limits (4.5 MB body on Hobby); Cloudflare Workers limits (10 ms CPU on Free)
- Emil Kowalski, `emilkowalski/skills` (animate, emil-design-eng, review-animations, break-ui, fix-layout-shift, mobile-native): easing tokens, durations, frequency rule, accordion recipe, press scale, hover gating, reduced motion, tabular numbers, truncation rules
