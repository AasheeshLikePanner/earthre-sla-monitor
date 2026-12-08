# SLA Monitor

**Live app:** https://earthre-sla-monitor-seven.vercel.app · **Last verified live:** 2026-12-08
**Demo video:** https://aasheesh01.neetorecord.com/watch/f5b562462b19fe4d4b8a

You upload a CSV of health checks and get a dashboard that tells you three things: how reliable each service was, when it broke, and how much SLA credit is owed.

---

## The problem

A company runs a few services (auth, payments, search, reports, notifications). A monitoring agent pings each one every 15 minutes and writes down the status code and how long it took. The company promises **99.9% uptime**. When a service misses that in a month, customers get a credit back.

The logs are messy. The same check shows up twice. Timestamps arrive in three formats. Some latencies are in seconds and some in milliseconds. Values go missing. Two agents report the same slot. If you just averaged the rows, you'd get the wrong answer.

So the job is to clean the data properly, score it honestly, and show the result in a way that's easy to act on.

## What you can do in the app

- **Upload one or more CSVs.** Each file becomes its own dataset and its own dashboard. Uploading the same file again is detected by a fingerprint of its content, so you won't get duplicates.
- **Collapse the stats.** Everything above the logs is one Summary section you can fold away, so the logs get the whole screen.
- **See the headline first.** A banner such as "5 of 5 services are below the 99.9% SLA", then cards for the worst service, total downtime, incident count and how many rows had to be fixed.
- **Scan each service.** One row per service with a bar per day: green is healthy, amber is downtime without an incident, red is a real incident. Hover a bar for that day's numbers, or click it to zoom in. The row also shows availability, error budget (how much downtime the promise allows), downtime, incidents and response times (p50 / p95).
- **See the actual outages.** Each incident has its start, end, length and the number of failed and slow slots, plus a link straight to the log rows behind it.
- **Read the bill.** Monthly SLA shows the availability and the credit owed per service per month. If the file only covers part of a month, it says so, for example "16% seen", and the credit is marked provisional.
- **Check the cleanup.** Data quality lists every fix the pipeline made (duplicates, timezone changes, unit conversions, missing values), and each one links to the affected rows.
- **Dig into the logs.** Every original row is there. You can filter by outcome or issue, page through, and expand a row to see the raw value next to the cleaned one.
- **Filter everything.** Pick a single day or a date range, and a service. The whole page recalculates. Filters live in the URL, so any view can be shared as a link.

## How it works

```text
  Browser                     Supabase Edge Function                 Postgres
 ─────────                    ──────────────────────                 ────────
 pick CSV(s) ── raw file ──▶  validate → clean → score  ── one ──▶   uploads
 checked in the browser        → find incidents          transaction  check_records
 (format, size, columns)                                              slot_results
                                                                       incidents
                                                                          │
 Next.js dashboard (Vercel, Mumbai) ◀── read-only queries + stats function ┘
```

1. **The browser checks the file first:** it must be a CSV, under 2 MiB, with the right columns. A bad file never leaves your machine, and you get a clear reason.
2. **The file goes straight to a Supabase Edge Function,** not through Vercel. That avoids Vercel's small request-size limit.
3. **The function runs the whole pipeline:** parse, clean, group into 15-minute slots, score each slot, find incidents, and work out monthly credits.
4. **Everything is saved in one database transaction.** If anything fails halfway, nothing is saved, so you never end up with half a dataset.
5. **The dashboard reads back** through read-only queries and one SQL function that computes the stats for any date range or service.

When you upload several files, they go **one at a time**, with one automatic retry. I tested sending three large files at the same moment, and the free-tier function ran out of resources on one of them. Sending the same files in sequence worked every time.

**Why these pieces**
- **Supabase Edge Function** as the cloud function: it's a real deployed serverless function on the free tier. It's also next to the database and can write everything in one transaction. I ruled out Cloudflare Workers because their free CPU limit (10 ms) is too small to parse a 1 MB CSV. I ruled out AWS Lambda because it needs a credit card.
- **Postgres (Supabase)** as the database: the data is relational (uploads → checks → slots → incidents), I need transactions, and the stats are easiest as SQL aggregates. A read-only security policy lets the dashboard query it safely with the public key.
- **Next.js on Vercel** for the UI: free hosting, server-rendered pages so the numbers are there on first load, and filters kept in the URL.

**Stack:** Next.js (App Router) + TypeScript, Tailwind, and shadcn/ui on Vercel. Supabase Edge Functions (Deno) and Postgres. No chart library: the bars are plain CSS.

**Speed:** the Vercel functions run in Mumbai, next to the database. An upload never changes after it's saved, so its data is cached on the server. Pages usually respond in about 0.3–0.5 s. When you change a filter, the controls stay put and only the data updates.

## What I found in the data

The five sample files (9, 12, 14, 21 and 30 days) all have the same kinds of mess:

| Problem | What the app does |
|---|---|
| The exact same check logged twice | Keeps one, counts it as a duplicate |
| Timestamps as ISO, Unix epoch seconds, or `+05:30` local time | Converts everything to UTC. A `+05:30` time can land on the previous UTC day. |
| search-api reports latency in **seconds** | Converts to milliseconds; otherwise search would look 1,000× faster |
| Missing or negative latency | Speed becomes "unknown", but the check still counts for uptime |
| One impossible status code per file | Excluded, rather than counted as downtime |
| Two agents checking the same slot | They vote; a tie counts as down |
| Shuffled rows, Windows line endings, files crossing month boundaries | All handled |

| Sample | Rows | Counted | Duplicates | Excluded | Epoch | `+05:30` | Seconds → ms | Missing latency |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 9 days | 4,672 | 4,664 | 7 | 1 | 70 | 32 | 924 | 56 |
| 12 days | 6,230 | 6,219 | 10 | 1 | 93 | 43 | 1,229 | 74 |
| 14 days | 7,269 | 7,256 | 12 | 1 | 109 | 50 | 1,435 | 87 |
| 21 days | 10,904 | 10,885 | 18 | 1 | 163 | 76 | 2,151 | 130 |
| 30 days | 15,577 | 15,551 | 25 | 1 | 233 | 109 | 3,095 | 186 |

Every service in every file misses 99.9%. Incidents explain the big drops, but scattered server errors on their own are enough to break the SLA.

## How I score things

- **Slots:** each check snaps to the nearest 15-minute slot (UTC).
- **Up or down:** a 5xx or no response is **down**, and a 4xx is **up** (the service answered). An invalid status is excluded.
- **Availability** = up slots ÷ slots that have data. Missing slots aren't assumed to be downtime; they show up as lower coverage instead.
- **Downtime:** each down slot counts as 15 minutes.
- **Error budget:** the downtime the promise allows. At 99.9% that's about 43 minutes in a 30-day month. Over 100% means the promise is broken.
- **Credits:** modelled on AWS. Under 99.9% is a 10% credit, under 99% is 30%, under 95% is 100%. They're calculated per UTC calendar month, and partial months are marked provisional.

### Incident detection

One random error isn't an incident. Looking at the data, I noticed that during real outages even the *successful* responses get 3–4× slower than normal. So:

- a slot is **bad** if it's down, or if it's up but more than 3× slower than that service's normal (median) speed;
- bad slots with at most 2 good slots between them are grouped together;
- a group needs at least 4 bad slots to count as an incident.

Against the answer key that came with the assignment, this finds **all 8 incidents with no false alarms**, and every start time matches. A few end times differ by one slot. These thresholds were tuned on five sample files, so they could overfit; they're all in one place, [`config.ts`](supabase/functions/_shared/config.ts).

## Assumptions and choices

The brief left some things open, so here's what I decided and why.

- **Which stats to show.** I picked what someone on call or in billing actually needs:
  - Is anything broken, and how badly? The banner, plus the worst service.
  - How much downtime, and is the error budget gone?
  - When exactly did it break? Incidents, with links to the logs.
  - What do we owe? Monthly credits.
  - Can I trust these numbers? The data quality counts.

  I left out a "current status" (the data is historical), MTBF (too few incidents to be meaningful) and per-agent stats (the second agent mostly overlaps the first).
- **Each upload is its own dataset.** The sample files overlap in time, so merging them would double-count.
- **A missing check isn't downtime.** If a slot has no data, it's excluded and shown as lower coverage. Otherwise a monitoring gap would look like an outage.
- **4xx counts as up.** The service answered; a client error isn't the provider's outage.
- **Slow but successful counts as up for the SLA,** but it still helps detect incidents.
- **Credits use AWS-style tiers per UTC calendar month.** The brief only says 99.9%, so I picked a common real-world scheme.
- **Duplicates are matched by file content (SHA-256), not by name.**

## Edge cases it handles

- **Bad files:** a wrong file type, an empty file, binary data, over 2 MiB, or missing columns. All are rejected with a clear message, and the browser catches most of them before upload.
- **Repeat uploads:** the same file twice, or the same file renamed, opens the existing dashboard. Five identical uploads at the same moment still produce exactly one dataset.
- **Double-clicking Upload** only sends one request.
- **Broken or odd links:** garbage URL parameters are reset to defaults, a backwards date range is swapped, dates outside the data are clamped, and a page number past the end goes to the last page. An unknown upload shows a proper "not found" page.
- **No results:** a filter with no matches shows an empty state with "Clear filters".
- **Slow or failing database:** the app retries twice, then shows a clear error with a Retry button.
- **Different screens:** checked at 360, 768, 1024 and 1440 px wide, on all five datasets, with no sideways scrolling. Text is never smaller than 12px, and the motion respects reduced-motion settings.

## Testing

- **64 pipeline tests,** including every sample file against [golden numbers](docs/golden.json) and named tests for the tricky cases (epoch seconds and milliseconds, odd timezones, 4xx/3xx codes, unit casing, NaN or `1,234` latencies).
- **A small Python reference** ([`docs/reference_clean.py`](docs/reference_clean.py)) computes the expected numbers on its own. The app matches it exactly for all five files.
- **Live smoke test** ([`scripts/smoke.sh`](scripts/smoke.sh)) checks real uploads, duplicates, empty, binary and oversized files, CORS and wrong HTTP methods against the deployed function.
- **End-to-end:** uploading new files through the real UI, including several at once, then opening each dashboard and checking the incident matches the data.

One honest note: end-to-end testing caught a real bug. New uploads were saving their summary as text instead of JSON, which crashed their dashboards. The five original files weren't affected, which is why it slipped through. It's fixed, and the app also tolerates the old format.

## Run it yourself

You need Node + pnpm, Deno, the Supabase CLI and a Supabase project. Copy `web/.env.example` to `web/.env.local` and fill in the project URL, the publishable key and `NEXT_PUBLIC_INGEST_URL`. Never put a service-role key in the web app.

```sh
supabase link --project-ref <your-ref>
supabase db push                                   # tables, indexes, stats function
supabase functions deploy ingest --no-verify-jwt   # the upload pipeline
pnpm --dir web install
pnpm --dir web dev                                 # http://localhost:3000

# tests
(cd supabase/functions && deno test -A _shared/)
deno test -A --no-check --sloppy-imports tests/
INGEST_URL=https://<ref>.supabase.co/functions/v1/ingest ./scripts/smoke.sh

# deploy the web app
(cd web && vercel --prod)
```

The function needs `SUPABASE_DB_URL` (the transaction pooler connection string) set as a secret. A daily Vercel cron pings `/api/keepalive` so the free Supabase project doesn't pause from inactivity.

## Limits and trade-offs

- **2 MiB / 100,000 rows per file.** A 5 MB test file ran the free-tier function out of resources, and 2 MB was fine.
- **No login.** Anyone with the link can view and upload. The size limit and duplicate detection are the only guards.
- **Identity is the file's content.** The same rows in a different order count as a new dataset.
- **Not tested yet:** Safari, a real phone, and 200% browser zoom.

## With more time

- Authentication and per-team data.
- Alerts when a service starts failing.
- Streaming uploads for much bigger files.
- Keeping the raw files so they can be reprocessed.
- Time-of-day baselines for "slow".
- Agent health.
- Deleting datasets.
- Request-based SLA, if request counts become available.
