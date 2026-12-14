import sqlite3
import unittest
from collections import defaultdict
from contextlib import closing

from detection import analyze_db, site_incidents, sleeping_periods
from feed import SCHEMA, UPSERT, timestamp


class HandoverRules(unittest.TestCase):
    def test_late_winner_reset_gap_and_retirement(self):
        start = timestamp("2026-12-07T00:00:00Z")
        with closing(sqlite3.connect(":memory:")) as db:
            db.row_factory = sqlite3.Row
            db.executescript(SCHEMA)
            db.execute("INSERT INTO inventory VALUES('T-1','T','C','CHARLIE','700','retired','2026-12-07T00:40:00Z')")
            db.execute("INSERT INTO feed_info VALUES(8,?,10)", (start,))
            arrivals = [
                (0, 10, 100, 300, .4), (2, 11, 600, 0, .2), (3, 12, 20, 0, None),
                (1, 13, 400, 300, .4), (2, 15, 550, 0, .3), (2, 14, 590, 300, .5),
                (5, 16, 30, 0, .4), (7, 17, 40, 0, .4)]
            for slot, seq, counter, avail, prb in arrivals:
                db.execute(UPSERT, ("T-1", start+slot*300, seq, counter, prb, 0, 0, 1, avail))
            result = analyze_db(db)
            stricter = analyze_db(db, min_down_intervals=3)
        self.assertEqual(result["clean"], 6)
        self.assertEqual(result["total_bytes"], 490)
        self.assertEqual(result["cells"][0]["states"], "AAUUMDMDRR")
        self.assertEqual(result["unplanned"], 1)
        self.assertEqual(result["mean_prb"], "38.00")
        self.assertEqual(stricter["unplanned"], 0)

    def test_transitive_overlap_touching_and_full_containment(self):
        spans = {"T": [(1, 4, "a"), (3, 6, "b"), (5, 8, "c"), (8, 10, "a")]}
        windows = defaultdict(list, T=[(300, 2400, "exact"), (2400, 2700, "partial")])
        events = site_incidents(spans, windows, 0)
        self.assertEqual([(e["start"], e["end"], e["tickets"]) for e in events],
                         [(1, 8, ["exact"]), (8, 10, [])])

    def test_sleep_requires_same_clock_demand_and_continuous_measurements(self):
        days = [None] * 576
        days[10:16] = [(42_000_000, 9, 300)] * 6
        days[298:304] = [(0, 0, 300)] * 6
        self.assertEqual(list(sleeping_periods(days))[0]["prior_bytes"], 252_000_000)
        days[300] = None
        self.assertEqual(list(sleeping_periods(days)), [])
        days[300] = (0, 0, 300)
        days[10:16] = [(0, 0, 300)] * 6
        self.assertEqual(list(sleeping_periods(days)), [])


if __name__ == "__main__":
    unittest.main()
