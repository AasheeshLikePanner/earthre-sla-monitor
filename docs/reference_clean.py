"""Reference implementation of the cleaning + SLA rules (independent check for the TypeScript pipeline).
Not production code. It exists so the implementation can be checked against
known-good numbers.  Run:  python3 -I docs/reference_clean.py <csv> [<csv>...]
Prints the golden JSON the TypeScript pipeline must reproduce exactly.
"""
import csv, io, json, math, re, sys, statistics
from collections import defaultdict, Counter
from datetime import datetime, timezone, timedelta

SLOT = 15 * 60                      # seconds per check slot
DEGRADED_MULTIPLIER = 3.0           # slot latency > 3x service baseline -> degraded
INCIDENT_MAX_GAP_SLOTS = 2          # up to 2 healthy slots inside one incident
INCIDENT_MIN_BAD_SLOTS = 4          # cluster needs >= 4 bad slots
SLA_TARGET = 99.9
CREDIT_TIERS = [(99.9, 99.0, 10), (99.0, 95.0, 30), (95.0, -1, 100)]  # [hi, lo) -> % credit
REQUIRED = ["service_id", "service_name", "timestamp", "status_code", "latency", "latency_unit", "agent", "region"]
ISO = re.compile(r"^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?([Zz]|[+-](0\d|1[0-4]):?[0-5]\d)?$")  # hour<=23, no leap second, offset<=14h
MIN_TS = datetime(2000, 1, 1, tzinfo=timezone.utc)


def parse_ts(raw, now):
    s = raw.strip()
    flags = []
    if re.fullmatch(r"\d{10}", s):
        t = datetime.fromtimestamp(int(s), timezone.utc); flags.append("epoch_seconds")
    elif re.fullmatch(r"\d{13}", s):
        t = datetime.fromtimestamp(int(s) / 1000, timezone.utc); flags.append("epoch_millis")
    elif ISO.match(s):
        try:   # real calendar check: Feb 30, hour 24, minute 60 -> rejected, never crash
            t = datetime.fromisoformat(s[:-1] + "+00:00" if s[-1] in "Zz" else s)
        except ValueError:
            return None, ["bad_timestamp"]
        if True:
            if t.tzinfo is None:
                t = t.replace(tzinfo=timezone.utc); flags.append("naive_assumed_utc")
            elif t.utcoffset() != timedelta(0):
                flags.append("offset_normalized")
        t = t.astimezone(timezone.utc)
    else:
        return None, ["bad_timestamp"]
    if t < MIN_TS or t > now + timedelta(days=1):
        return None, ["timestamp_out_of_range"]
    epoch = t.timestamp()
    slot = math.floor(epoch / SLOT + 0.5) * SLOT   # half rounds UP, same as JS Math.round (Python round() is banker's)
    if slot != epoch:
        flags.append("off_grid_snapped")
    return datetime.fromtimestamp(slot, timezone.utc), flags


def parse_latency(raw, unit):
    s, u = raw.strip(), unit.strip().lower()
    if s == "":
        return None, ["latency_missing"]
    try:
        v = float(s)
    except ValueError:
        return None, ["latency_unparseable"]
    if v != v or v in (float("inf"), float("-inf")):
        return None, ["latency_unparseable"]
    if u == "s":
        v, f = v * 1000, ["latency_seconds_converted"]
    elif u == "ms":
        f = []
    else:
        return None, ["latency_unit_unknown"]
    if v < 0:
        return None, f + ["latency_negative"]
    return round(v, 3), f


def parse_status(raw):
    s = raw.strip()
    if s == "":
        return None, "down", ["no_response"]
    if re.fullmatch(r"\d{3}", s) and 100 <= int(s) <= 599:
        c = int(s)
        if c >= 500: return c, "down", []
        if c >= 400: return c, "up", ["client_error_4xx"]
        return c, "up", []
    return None, None, ["invalid_status"]       # excluded from SLA


def process(text, now=None):
    now = now or datetime.now(timezone.utc)
    text = text.lstrip("﻿")
    rows = list(csv.reader(io.StringIO(text)))
    header = [h.strip().lower() for h in rows[0]]
    missing = [c for c in REQUIRED if c not in header]
    if missing:
        raise ValueError(f"missing columns: {missing}")
    idx = {c: header.index(c) for c in REQUIRED}
    recs = []
    for line_no, r in enumerate(rows[1:], start=2):
        if not any(x.strip() for x in r):
            continue
        rec = {"line": line_no, "flags": []}
        if len(r) != len(header):
            rec.update(disposition="rejected", flags=["column_count_mismatch"]); recs.append(rec); continue
        g = lambda c: r[idx[c]]
        rec["service_id"] = g("service_id").strip()
        rec["service_name"] = g("service_name").strip()
        rec["agent"] = g("agent").strip() or "unknown"
        if not rec["service_id"]:
            rec.update(disposition="rejected", flags=["missing_service"]); recs.append(rec); continue
        slot, f = parse_ts(g("timestamp"), now); rec["flags"] += f
        if slot is None:
            rec["disposition"] = "rejected"; recs.append(rec); continue
        rec["slot"] = slot
        rec["status"], rec["outcome"], f = parse_status(g("status_code")); rec["flags"] += f
        rec["latency_ms"], f = parse_latency(g("latency"), g("latency_unit")); rec["flags"] += f
        rec["disposition"] = "excluded" if rec["outcome"] is None else "counted"
        recs.append(rec)

    # same (service, slot, agent) -> keep best, others duplicate
    groups = defaultdict(list)
    for rec in recs:
        if rec["disposition"] != "rejected":
            groups[(rec["service_id"], rec["slot"], rec["agent"])].append(rec)
    for g in groups.values():
        g.sort(key=lambda x: (x["disposition"] != "counted", x["latency_ms"] is None, x["line"]))
        outs = {x["outcome"] for x in g if x["disposition"] == "counted"}
        if len(outs) > 1: g[0]["flags"].append("same_agent_conflict")
        for x in g[1:]:
            x["disposition"] = "duplicate"

    counted = [x for x in recs if x["disposition"] == "counted"]
    by_slot = defaultdict(list)
    for x in counted:
        by_slot[(x["service_id"], x["slot"])].append(x)
    services = sorted({x["service_id"] for x in recs if x.get("slot")})
    all_slots = [x["slot"] for x in recs if x.get("slot")]
    lo, hi = min(all_slots), max(all_slots)
    grid = []
    t = lo
    while t <= hi:
        grid.append(t); t += timedelta(seconds=SLOT)

    baseline = {}
    for s in services:
        v = [x["latency_ms"] for x in counted if x["service_id"] == s and x["outcome"] == "up" and x["latency_ms"] is not None]
        baseline[s] = statistics.median(v) if v else None

    slots = {}
    for s in services:
        for t in grid:
            obs = by_slot.get((s, t), [])
            if not obs:
                has_any = any(x.get("slot") == t and x["service_id"] == s for x in recs)
                slots[(s, t)] = {"outcome": "unknown" if has_any else "missing", "latency": None, "conflict": False}
                continue
            down = sum(o["outcome"] == "down" for o in obs); up = len(obs) - down
            outcome = "down" if down >= up else "up"
            lats = [o["latency_ms"] for o in obs if o["latency_ms"] is not None]
            lat = statistics.median(lats) if lats else None
            if outcome == "up" and lat is not None and baseline[s] is not None and lat > DEGRADED_MULTIPLIER * baseline[s]:
                outcome = "degraded"
            slots[(s, t)] = {"outcome": outcome, "latency": lat, "conflict": up > 0 and down > 0}

    out = {"period": [lo.isoformat(), (hi + timedelta(seconds=SLOT)).isoformat()],
           "rows": len(recs), "dispositions": dict(Counter(x["disposition"] for x in recs)),
           "flags": dict(sorted(Counter(f for x in recs for f in x["flags"]).items())),
           "services": {}, "incidents": [], "monthly": []}
    for s in services:
        oc = Counter(slots[(s, t)]["outcome"] for t in grid)
        good = oc["up"] + oc["degraded"]; total = good + oc["down"]
        lats = sorted(slots[(s, t)]["latency"] for t in grid if slots[(s, t)]["latency"] is not None)
        p95 = lats[math.ceil(0.95 * len(lats)) - 1] if lats else None  # nearest-rank == SQL percentile_disc(0.95)
        out["services"][s] = {"slots": dict(oc), "availability_pct": round(100 * good / total, 3) if total else None,
                              "downtime_min": oc["down"] * 15, "baseline_p50_ms": baseline[s], "p95_ms": p95,
                              "conflicts": sum(slots[(s, t)]["conflict"] for t in grid)}
        bad = [t for t in grid if slots[(s, t)]["outcome"] in ("down", "degraded")]
        cl, cur = [], []
        for t in bad:
            if cur and (t - cur[-1]) <= timedelta(seconds=SLOT * (INCIDENT_MAX_GAP_SLOTS + 1)):
                cur.append(t)
            else:
                if cur: cl.append(cur)
                cur = [t]
        if cur: cl.append(cur)
        for c in cl:
            if len(c) >= INCIDENT_MIN_BAD_SLOTS:
                win = [t for t in grid if c[0] <= t <= c[-1]]
                out["incidents"].append({"service": s, "start": c[0].isoformat(),
                    "end": (c[-1] + timedelta(seconds=SLOT)).isoformat(),
                    "duration_min": int((c[-1] - c[0]).total_seconds() / 60) + 15,
                    "down_slots": sum(slots[(s, t)]["outcome"] == "down" for t in win),
                    "degraded_slots": sum(slots[(s, t)]["outcome"] == "degraded" for t in win)})
        months = sorted({t.strftime("%Y-%m") for t in grid})
        for m in months:
            mt = [t for t in grid if t.strftime("%Y-%m") == m]
            moc = Counter(slots[(s, t)]["outcome"] for t in mt)
            g2 = moc["up"] + moc["degraded"]; tot2 = g2 + moc["down"]
            y, mo = map(int, m.split("-"))
            dim = ((datetime(y + (mo == 12), mo % 12 + 1, 1) - datetime(y, mo, 1)).days)
            av = round(100 * g2 / tot2, 3) if tot2 else None
            credit = 0
            if av is not None:
                for hi_, lo_, pct in CREDIT_TIERS:
                    if lo_ <= av < hi_: credit = pct
            out["monthly"].append({"service": s, "month": m, "availability_pct": av,
                                   "coverage_pct": round(100 * tot2 / (dim * 96), 1),
                                   "breach": av is not None and av < SLA_TARGET, "credit_pct": credit})
    return out


if __name__ == "__main__":
    now = datetime(2026, 12, 4, tzinfo=timezone.utc)
    res = {p.split("/")[-1]: process(open(p, encoding="utf-8", newline="").read(), now) for p in sys.argv[1:]}
    print(json.dumps(res, indent=1, default=str))
