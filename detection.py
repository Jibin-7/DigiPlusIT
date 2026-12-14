"""Derive a handover from the clean checkpoint, working on one cell at a time."""
import sqlite3
from collections import defaultdict
from contextlib import closing
from datetime import datetime, timedelta, timezone
from itertools import groupby
from statistics import median

from feed import STEP, timestamp

IST = timezone(timedelta(hours=5, minutes=30))
HANDOVER = "NOC-9024"
# Inferred for these three vendors from the clean-data per-cell ranges.
PRB_SCALE = {"ALPHA": 1, "BRAVO": 1, "CHARLIE": 100}
DAY = 288


def utc(epoch):
    return datetime.fromtimestamp(epoch, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def window_epoch(value):
    dt = datetime.fromisoformat(value)
    return int((dt if dt.tzinfo else dt.replace(tzinfo=IST)).timestamp())


def volume(previous, current):
    if previous is None:
        return 0
    return current if current < previous else current - previous


def runs(indices):
    for _, group in groupby(enumerate(indices), lambda pair: pair[1] - pair[0]):
        slots = [i for _, i in group]
        yield slots[0], slots[-1] + 1


def sleeping_periods(points):
    # None also represents a counter delta spanning a gap; it has no single-slot attribution.
    quiet = (i for i, p in enumerate(points) if i >= DAY and p and p == (0, 0, 300))
    for a, b in runs(quiet):
        if b - a < 6:
            continue
        comparable = [p for p in points[a-DAY:b-DAY] if p and p[0] is not None and p[2] == 300]
        # A trickle from one user is common during routine overnight quiet periods.
        busy = [p for p in comparable if p[0] >= 10_000_000 and p[1] >= 5]
        if len(comparable) < 0.8 * (b-a) or len(busy) < 0.8 * len(comparable):
            continue
        yield {"start": a, "end": b, "matched": len(comparable), "busy": len(busy),
               "prior_bytes": sum(p[0] for p in comparable),
               "prior_users": median(p[1] for p in comparable)}


def site_incidents(cell_runs, windows, start):
    incidents = []
    for site, spans in sorted(cell_runs.items()):
        merged = []
        for a, b, cell in sorted(spans):
            if merged and a < merged[-1]["end"]:
                event = merged[-1]
                event["end"] = max(event["end"], b)
            else:
                event = {"site": site, "start": a, "end": b, "cells": set(), "runs": []}
                merged.append(event)
            event["cells"].add(cell)
            event["runs"].append([cell, a, b])
        for event in merged:
            a, b = (start + event[k] * STEP for k in ("start", "end"))
            event["tickets"] = [ticket for l, r, ticket in windows[site] if l <= a and b <= r]
            event["planned"] = bool(event["tickets"])
            event["cells"] = sorted(event["cells"])
            incidents.append(event)
    return sorted(incidents, key=lambda event: (event["start"], event["site"]))


def analyze(path, min_down_intervals=2):
    with closing(sqlite3.connect(path)) as db:
        db.row_factory = sqlite3.Row
        return analyze_db(db, min_down_intervals)


def analyze_db(db, min_down_intervals=2):
    if min_down_intervals < 1:
        raise ValueError("Minimum down intervals must be positive")
    arrivals, start, slots = db.execute("SELECT * FROM feed_info").fetchone()
    windows = defaultdict(list)
    for row in db.execute("SELECT * FROM windows"):
        windows[row["site_id"]].append((window_epoch(row["start_ist"]), window_epoch(row["end_ist"]), row["ticket"]))
    traffic = [0] * slots
    clean = prb_count = resets = 0
    prb_sum = 0.0
    cells, suspects = [], []
    cell_runs = defaultdict(list)
    vendors = defaultdict(lambda: {"count": 0, "max": None, "over_one": 0})
    for cell in db.execute("SELECT * FROM inventory ORDER BY cell_id"):
        cid, site, vendor = (cell[k] for k in ("cell_id", "site_id", "vendor"))
        states = ["M"] * slots
        if retired := cell["decommissioned_at"]:
            cut = min(slots, max(0, (timestamp(retired) - start) // STEP))
            states[cut:] = ["R"] * (slots-cut)
        points = [None] * slots
        previous, last_slot = None, None
        for row in db.execute("SELECT * FROM readings WHERE cell=? ORDER BY slot", (cid,)):
            i = (row["slot"] - start) // STEP
            counter, available = row["counter"], row["avail"]
            delta = volume(previous, counter)
            resets += int(previous is not None and counter < previous)
            clean += 1
            traffic[i] += delta
            states[i] = "D" if available == 0 else "A"
            points[i] = (delta if last_slot == i-1 else None, row["users"], available)
            previous, last_slot = counter, i
            if (raw := row["prb"]) is not None:
                scaled = raw * PRB_SCALE[vendor]
                if not 0 <= scaled <= 100:
                    raise ValueError(f"Out-of-range normalized PRB at {cid}, {utc(row['slot'])}")
                prb_sum += scaled
                prb_count += 1
                profile = vendors[vendor]
                profile["count"] += 1
                profile["max"] = raw if profile["max"] is None else max(raw, profile["max"])
                profile["over_one"] += int(raw > 1)
        for a, b in runs(i for i, state in enumerate(states) if state == "D"):
            if b-a >= min_down_intervals:
                cell_runs[site].append((a, b, cid))
        periods = list(sleeping_periods(points))
        if periods:
            suspects.append({"cell": cid, "site": site, "periods": periods})
            for period in periods:
                a, b = period["start"], period["end"]
                states[a:b] = ["S"] * (b-a)
        cells.append({"id": cid, "site": site, "vendor": vendor, "cluster": cell["cluster"],
                      "states": states})
    incidents = site_incidents(cell_runs, windows, start)
    by_id = {c["id"]: c for c in cells}
    for event in incidents:
        for cid, a, b in event["runs"]:
            by_id[cid]["states"][a:b] = ["P" if event["planned"] else "U"] * (b-a)
    for cell in cells:
        cell["states"] = "".join(cell["states"])
    total = sum(traffic)
    return {"handover_ref": HANDOVER, "start": utc(start), "slots": slots,
            "min_down_intervals": min_down_intervals,
            "slot_seconds": STEP, "arrivals": arrivals, "clean": clean, "total_bytes": total,
            "traffic_gb": f"{total/1e9:.2f}", "unplanned": sum(not x["planned"] for x in incidents),
            "mean_prb": f"{prb_sum/prb_count:.2f}" if prb_count else None, "prb_samples": prb_count,
            "prb_profiles": dict(vendors), "resets": resets, "traffic_by_slot": traffic,
            "incidents": incidents, "cells": cells, "suspects": suspects}
