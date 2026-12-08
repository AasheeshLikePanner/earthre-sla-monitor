# SLA monitoring dashboard

Upload a health-check CSV to calculate service availability, monthly SLA credits, incidents, and data quality, with an auditable log of every observation. All times are UTC and each upload is a separate dataset.

**Live URL:** https://earthre-sla-monitor-seven.vercel.app. **Last verified live:** 2026-12-05.

## Architecture

```text
Browser ── raw CSV ──> Supabase Edge Function ── one transaction ──> Postgres
   │                        (validate, clean, score)                    │
   └──── Next.js dashboard on Vercel <── read-only RLS + stats RPC ────┘
```

Next.js server components read with the publishable key; the browser sends uploads directly to the Deno function, avoiding Vercel's request-body limit. Postgres provides transactions and SQL aggregates; the function uses postgres.js with prepared statements disabled. Deno's CSV library handles quoted fields. Plain CSS bars avoid a charting dependency. The UI uses shadcn/ui (Radix) for the dialog, date picker, selects, checkbox, tooltip and toggle; filter state lives in the URL.

**Speed.** The Vercel functions run in `bom1` (Mumbai), next to the `ap-south-1` database. An upload never changes after ingest (its id is the hash of its bytes), so per-upload reads, stats and log pages are cached for an hour; the upload list is cached for 15 s. Navigation streams the page: the stats only reload when the date range or service changes, and paging the logs keeps the page in place. Transient PostgREST failures are retried twice and logged. Typical page responses are 0.3–0.5 s on the live site. A Vercel-only upload function would impose a smaller body limit; a REST-only write sequence would not guarantee atomicity; SQLite would not provide the same hosted database arrangement.

## Data findings

The five sample files contain shuffled rows, CRLF endings, UTC, epoch and offset timestamps (which can cross a UTC date), exact and differently formatted duplicates, and overlapping agents. Same-agent duplicates prefer valid status and non-null latency; multiple agents vote per slot. Latency in seconds is converted to milliseconds; missing and negative values are preserved as audit flags, not reasons to discard availability. Invalid status is excluded, not treated as downtime. Real slow responses are retained and may be degraded. Incidents combine intermittent 5xx and slow 200s; two files cross month boundaries.

| Sample | Rows | Counted | Duplicates | Excluded | Epoch seconds | Offset | Seconds converted | Missing latency | Negative latency | Invalid status |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 9d | 4,672 | 4,664 | 7 | 1 | 70 | 32 | 924 | 56 | 1 | 1 |
| 12d | 6,230 | 6,219 | 10 | 1 | 93 | 43 | 1,229 | 74 | 1 | 1 |
| 14d | 7,269 | 7,256 | 12 | 1 | 109 | 50 | 1,435 | 87 | 1 | 1 |
| 21d | 10,904 | 10,885 | 18 | 1 | 163 | 76 | 2,151 | 130 | 1 | 1 |
| 30d | 15,577 | 15,551 | 25 | 1 | 233 | 109 | 3,095 | 186 | 1 | 1 |

Every service in every sample falls below 99.9% availability. Incidents explain the large dips, but scattered 5xx responses alone also break the SLA. During incidents, successful checks can be 3–4 times slower than baseline; this motivated the degraded category. Detailed expected metrics are in [docs/golden.json](docs/golden.json).

## Definitions and assumptions

Checks are snapped to the nearest 15-minute UTC slot. 5xx and no response are down; 4xx is up; invalid status is excluded. Agent vote ties count as down. Degraded slots are available for SLA purposes. On the uptime bars, red marks a day with an incident and amber a day with downtime but no incident. Missing and unknown slots are excluded from the availability denominator, with coverage displayed separately; missing checks are not assumed to be downtime. Credits use AWS-inspired tiers, by UTC calendar month, and partial months are provisional. Upload identity is the SHA-256 of file bytes: a different name is a duplicate, but reordered rows make a new dataset.

The dashboard emphasizes availability, downtime, error budget, latency, coverage, incidents and data quality for on-call and billing. It intentionally omits a current status for historical data, MTBF for a small incident sample, and per-agent statistics when the second agent mostly overlaps.

## Incident detection

A bad slot is down or degraded (an up slot above three times the service's median up-observation latency). Cluster bad slots with at most two intervening slots and retain clusters of at least four bad slots. The interval runs from the first bad slot through the end of the last. Against the supplied key, this finds all 8 incidents with no extra incidents and exact starts. Some ends are one slot earlier than the key; the 9d reports incident ends 45 minutes later because failures continue. These constants were tuned on five synthetic files and may overfit; they are in `supabase/functions/_shared/config.ts`.

## Run, test and deploy

Requirements: Node and pnpm, Deno, Supabase CLI, and a Supabase project. Copy `web/.env.example` to `web/.env.local` and set the project URL, publishable/anon key, and `NEXT_PUBLIC_INGEST_URL`. Never put a service-role key in the web app. Link a designated Supabase project with `supabase link --project-ref <ref>`, then:

```sh
supabase db push   # 0001_init.sql, 0002_logs_index.sql
supabase functions deploy ingest --no-verify-jwt
pnpm --dir web install
pnpm --dir web dev
# Tests and build
(cd supabase/functions && deno test -A _shared/)   # pipeline, golden, named §15 edge cases
deno test -A --no-check --sloppy-imports tests/
pnpm --dir web lint
pnpm --dir web build
# After deploying the function and uploading the 30d sample:
INGEST_URL=https://YOUR-PROJECT.supabase.co/functions/v1/ingest ./scripts/smoke.sh
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/sql_check.sql
# Deploy web/ to a designated Vercel project with the same public env vars:
(cd web && vercel --prod)
```

The function needs `SUPABASE_DB_URL`; set it as a function secret if it is not already available, using the transaction pooler connection string. Set `ALLOWED_ORIGIN` to the deployed site origin if desired. The Vercel cron calls `/api/keepalive` daily, but a free Supabase project can still pause: restore it in the Supabase dashboard, verify the database and function, then redeploy if needed. Several CSVs can be selected or dropped at once; they upload one at a time with one automatic retry, because a free-tier Edge worker can run out of resources (HTTP 546) when several large files are processed simultaneously (observed: three files at once failed one of them; the same files in sequence all succeeded). There is no authentication or rate limiting; public URLs permit uploads, and 2 MiB / 100,000-row upload limits plus hash deduplication are the current mitigations. Storage is finite (roughly 6 MB per 30-day dataset, around 80 such uploads on a 500 MB free database).

## Measurements and remaining work

On this development machine, the 1,167,719-byte 30d sample took 72–96 ms pipeline wall time over three runs; this is not a cloud CPU measurement. A 5,242,835-byte synthetic CSV with 70,885 repeated sample rows took 294 ms locally. A 5,241,797-byte cloud ingest exceeded the Edge worker resource limit (HTTP 546); a 2,096,069-byte synthetic file completed in 4.10 s wall time with 324 ms reported pipeline duration. The upload limit is therefore 2 MiB and 100,000 rows. Pipeline duration is wall time, not a cloud CPU measurement; CPU remains unverified. Smoke checks passed against the local and deployed functions, and the SQL check matched the golden metrics in both databases. Every SPEC §15 edge case is either a named Deno test or was checked against the live deployment (duplicate, renamed and concurrent uploads; URL normalization, clamping and swapping; empty states; unknown uploads; server-rendered content). All five datasets were checked at 360, 768, 1024 and 1440 px for horizontal overflow, and no visible text is below 12 px. Reduced-motion behavior was checked in the live browser. Not yet checked: Safari, a real phone and 200% browser zoom. The "Couldn't load the data" error was traced to a real bug: the ingest function stored new reports as a JSON string instead of an object (the five original uploads were unaffected), so any newly uploaded dataset crashed its dashboard. It now uses postgres.js `json()`, the web app also tolerates the old format, and a fresh upload was verified end to end. The smoke script only re-uploads the samples (duplicates), so it cannot catch insert-path bugs; fresh uploads were tested manually and the test rows deleted.

With more time: archive raw files and support reprocessing, stream large files, add authentication and tenant isolation, use time-of-day baselines, add agent health and alerts, support deletion, property-test the parser, and calculate request-based SLA if request counts become available.
