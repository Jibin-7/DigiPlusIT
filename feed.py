"""Read a live CSV stream in bounded batches and checkpoint winning readings on disk."""
import csv
import sqlite3
from pathlib import Path
from collections import deque
from concurrent.futures import ProcessPoolExecutor
from contextlib import closing
from datetime import datetime
from functools import lru_cache
from itertools import islice

STEP = 300
FIELDS = ("ingest_seq", "ts", "cell_id", "dl_bytes_total", "prb_util",
          "rrc_conn", "drop_calls", "call_attempts", "avail_sec")
SCHEMA = """
CREATE TABLE readings (
  cell TEXT, slot INTEGER, seq INTEGER, counter INTEGER, prb REAL,
  users INTEGER, drops INTEGER, attempts INTEGER, avail INTEGER,
  PRIMARY KEY (cell, slot)
) WITHOUT ROWID;
CREATE TABLE inventory (cell_id TEXT PRIMARY KEY, site_id TEXT, cluster TEXT,
  vendor TEXT, band_mhz TEXT, status TEXT, decommissioned_at TEXT);
CREATE TABLE windows (ticket TEXT, site_id TEXT, activity TEXT, start_ist TEXT, end_ist TEXT);
CREATE TABLE feed_info (arrivals INTEGER, start INTEGER, slots INTEGER);
"""
UPSERT = """
INSERT INTO readings VALUES(?,?,?,?,?,?,?,?,?)
ON CONFLICT(cell,slot) DO UPDATE SET seq=excluded.seq, counter=excluded.counter,
  prb=excluded.prb, users=excluded.users, drops=excluded.drops,
  attempts=excluded.attempts, avail=excluded.avail
WHERE excluded.seq > readings.seq
"""


@lru_cache(maxsize=2048)
def timestamp(value):
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        raise ValueError(f"UTC offset required for {value}")
    if dt.microsecond or int(dt.timestamp()) % STEP:
        raise ValueError(f"Off-grid time {value}")
    return int(dt.timestamp())


def parse_batch(batch):
    parsed = []
    for seq, ts, cell, counter, prb, users, drops, attempts, avail in batch:
        parsed.append((cell, timestamp(ts), int(seq), int(counter), float(prb) if prb else None,
                       int(users), int(drops), int(attempts), int(avail)))
    return parsed


def batches(path, batch_size=2048):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.reader(stream)
        header = next(reader)
        indices = [header.index(field) for field in FIELDS]
        records = (tuple(row[i] for i in indices) for row in reader)
        while batch := list(islice(records, batch_size)):
            yield batch


def ordered_batches(path, workers):
    source = batches(path)
    if workers == 1:
        yield from map(parse_batch, source)
        return
    # Backpressure also bounds memory on Python versions before Executor.map(buffersize=...).
    with ProcessPoolExecutor(workers) as pool:
        pending = deque()
        for batch in source:
            pending.append(pool.submit(parse_batch, batch))
            if len(pending) == 2 * workers:
                yield pending.popleft().result()
        while pending:
            yield pending.popleft().result()


def metadata(db, table, path, fields):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        rows = csv.DictReader(stream)
        values = (tuple(row[f] for f in fields) for row in rows)
        db.executemany(f"INSERT INTO {table} VALUES({','.join('?' for _ in fields)})", values)


def ingest(data, path, workers, start, hours):
    if workers < 1 or hours <= 0:
        raise ValueError("workers and hours must be positive")
    with closing(sqlite3.connect(path)) as db, db:
        db.executescript(SCHEMA)
        metadata(db, "inventory", data / "cells.csv",
                 "cell_id site_id cluster vendor band_mhz status decommissioned_at".split())
        metadata(db, "windows", data / "maintenance.csv",
                 "ticket site_id activity start_ist end_ist".split())
        arrivals = 0
        for batch in ordered_batches(data / "kpi_5min.csv", workers):
            db.executemany(UPSERT, batch)
            arrivals += len(batch)
        if not arrivals:
            raise ValueError("Empty KPI feed")
        if db.execute("SELECT cell FROM readings EXCEPT SELECT cell_id FROM inventory LIMIT 1").fetchone():
            raise ValueError("KPI contains a cell absent from inventory")
        low, high = db.execute("SELECT min(slot), max(slot) FROM readings").fetchone()
        if low < start or high >= start + hours * 3600:
            raise ValueError("Reading outside the specified feed period")
        db.execute("INSERT INTO feed_info VALUES(?,?,?)", (arrivals, start, hours * 12))
    return arrivals


def ingest_late(db_path, late_path, workers, start, hours):
    """Apply a correction feed by ingest_seq without replaying the original KPI file."""
    if workers < 1 or hours <= 0:
        raise ValueError("workers and hours must be positive")
    bounds = (start, start + hours * 3600)
    with closing(sqlite3.connect(db_path)) as db, db:
        db.execute("CREATE TABLE IF NOT EXISTS late_applied (seq INTEGER PRIMARY KEY)")
        inventory = {row[0] for row in db.execute("SELECT cell_id FROM inventory")}
        rows, inserted, changed = 0, 0, 0
        for batch in ordered_batches(late_path, workers):
            for reading in batch:
                cell, slot, seq = reading[:3]
                rows += 1
                if cell not in inventory:
                    raise ValueError(f"Late reading contains an unknown cell: {cell}")
                if not bounds[0] <= slot < bounds[1]:
                    raise ValueError(f"Late reading is outside the feed period: {cell}, {slot}")
                marker = db.execute("INSERT OR IGNORE INTO late_applied VALUES(?)", (seq,))
                if not marker.rowcount:
                    continue
                inserted += 1
                db.execute(UPSERT, reading)
                changed += db.execute("SELECT changes()").fetchone()[0]
        if inserted:
            db.execute("UPDATE feed_info SET arrivals=arrivals+?", (inserted,))
        return {"rows": rows, "new_rows": inserted, "winning_updates": changed}
