"""Run, replay, serve or export the network handover using Python's standard library."""
import argparse
import json
import os
import sqlite3
import tempfile
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from time import perf_counter
from urllib.parse import urlsplit

from detection import HANDOVER, analyze
from feed import ingest, ingest_late, timestamp

WEB = Path(__file__).resolve().parent / "web"
DEFAULT_DB = Path("build/feed.sqlite")


def brief(report):
    return {key: report[key] for key in ("handover_ref", "clean", "traffic_gb", "unplanned", "mean_prb")} | {
        "sleeping_cells": [item["cell"] for item in report["suspects"]]}


def save_report(db_file, report):
    with closing(sqlite3.connect(db_file)) as db, db:
        db.execute("CREATE TABLE IF NOT EXISTS handover (id INTEGER PRIMARY KEY, body TEXT)")
        db.execute("INSERT OR REPLACE INTO handover VALUES(1,?)", (json.dumps(report, separators=(",", ":")),))


def read_report(db_file):
    with closing(sqlite3.connect(db_file.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        return json.loads(db.execute("SELECT body FROM handover WHERE id=1").fetchone()[0])


def build(args):
    began = perf_counter()
    args.db.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.db.parent) as staging:
        checkpoint = Path(staging) / "feed.sqlite"
        ingest(args.data, checkpoint, args.workers, timestamp(args.start), args.hours)
        report = analyze(checkpoint)
        save_report(checkpoint, report)
        os.replace(checkpoint, args.db)
    seconds = perf_counter() - began
    print(json.dumps(brief(report)))
    print(f"{report['arrivals']} arrivals, {args.workers} worker(s), {seconds:.4f} seconds, "
          f"{report['arrivals']/seconds:.0f} input rows/second")


def page(report=None):
    html = (WEB / "index.html").read_text(encoding="utf-8")
    css = (WEB / "console.css").read_text(encoding="utf-8")
    js = (WEB / "console.js").read_text(encoding="utf-8")
    payload = json.dumps(report, separators=(",", ":")).replace("<", r"\u003c") if report is not None else "null"
    return html.replace("/* CONSOLE_CSS */", css).replace("/* CONSOLE_JS */", js).replace("<!-- REPORT -->", payload)


def serve(args):
    # Validate the checkpoint before printing a URL. Each request sees the current published build.
    read_report(args.db)

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            route = urlsplit(self.path).path
            status = 200
            mime = "application/json"
            if route == "/":
                body = page()
                mime = "text/html"
            elif route in ("/api/handover", "/api/summary"):
                report = read_report(args.db)
                body = json.dumps(report if route == "/api/handover" else brief(report))
            else:
                body = json.dumps({"handover_ref": HANDOVER, "error": "Route not found"})
                status = 404
            data = body.encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", mime + "; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        print(f"http://127.0.0.1:{server.server_port}", flush=True)
        server.serve_forever()


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    commands = cli.add_subparsers(dest="action", required=True)
    run = commands.add_parser("run", help="Stream the CSVs, checkpoint and analyze")
    run.add_argument("--data", type=Path, required=True, help="Directory containing the three CSVs")
    run.add_argument("--workers", type=int, default=4)
    run.add_argument("--start", default="2026-12-07T00:00:00Z")
    run.add_argument("--hours", type=int, default=48)
    replay = commands.add_parser("replay", help="Reapply detection to cached clean counters")
    replay.add_argument("--min-down-intervals", type=int, default=2)
    late = commands.add_parser("apply-late", help="Apply a late CSV to an existing checkpoint")
    late.add_argument("--late", type=Path, required=True, help="Late readings CSV")
    late.add_argument("--workers", type=int, default=4)
    late.add_argument("--start", default="2026-12-07T00:00:00Z")
    late.add_argument("--hours", type=int, default=48)
    late.add_argument("--min-down-intervals", type=int, default=3)
    host = commands.add_parser("serve", help="Open the local HTTP API and web console")
    host.add_argument("--port", type=int, default=8765)
    export = commands.add_parser("export", help="Save a private, self-contained HTML console")
    export.add_argument("--out", type=Path, required=True)
    for command in (run, replay, late, host, export):
        command.add_argument("--db", type=Path, default=DEFAULT_DB)
    args = cli.parse_args()
    if args.action == "run":
        build(args)
    elif args.action == "serve":
        serve(args)
    elif args.action == "replay":
        if not args.db.is_file():
            cli.error("Build the checkpoint with run first")
        report = analyze(args.db, args.min_down_intervals)
        save_report(args.db, report)
        print(json.dumps(brief(report)))
    elif args.action == "apply-late":
        if not args.db.is_file():
            cli.error("Build the checkpoint with run first")
        result = ingest_late(args.db, args.late, args.workers, timestamp(args.start), args.hours)
        report = analyze(args.db, args.min_down_intervals)
        save_report(args.db, report)
        print(json.dumps({"late_feed": result, **brief(report)}))
    else:
        html = page(read_report(args.db))
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(html, encoding="utf-8")
        print(args.out.resolve())


if __name__ == "__main__":
    main()
