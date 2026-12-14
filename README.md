<<<<<<< HEAD
DGP1.eyJ2IjoxLCJyIjoiMjMyMTg0IiwibiI6IkppYmluIFNhanUgSm9zZXBoIiwicyI6MTc5NzIyNzU0NjQ2OSwiYSI6eyJhMSI6IjI3MjI4MCIsImEyIjoiNzAyMDcuMjAiLCJhMyI6IjIzIiwiYTQiOiI0Mi4wNyIsImE1IjoiTUg0NDk3LTEsIE1INDk5MS0yLCBNSDU5NDItMiwgTUg2NTIwLTEsIE1INjY3OS0zLCBNSDkyNzYtMSIsImE2IjoiNzAyMDguMDQiLCJhNyI6IjIxIn0sInQiOnsiYTEiOlsxNDczMTg1LDE0NzMxODVdLCJhMiI6WzE0ODUxMDYsMTQ4NTEwNl0sImEzIjpbMTQ5NzY2MiwxNDk3NjYyXSwiYTQiOlsxNTAzNzYyLDE1MDM3NjJdLCJhNSI6WzE1MTEwNDQsMTUxMTA0NF0sImE2IjpbNDE3MTc4MCw0MTcxNzgwXSwiYTciOls0MTcyMDg1LDQxNzIwODVdfSwiY3IiOjM3NzA4NDIsImciOjc1Mzc3MDd9.4jp5cx

# Network handover

This project turns two days of five-minute network readings into a shift handover. It processes 480 cells, keeps the best reading for each cell and time slot, calculates traffic, identifies outages, and flags cells that appear active but have stopped serving users.

The console runs locally in a browser. It uses Python’s standard library and has no login or external service dependency.

## Results

A1–A5 are from the original feed and two-interval incident rule. A6 and A7 apply the late correction file and the updated three-interval rule.

| Answer | Result |
| --- | --- |
| Clean readings (A1) | 272,280 |
| Original-feed traffic (A2) | 70,207.20 GB |
| Original unplanned site incidents (A3) | 23 |
| Mean PRB (A4) | 42.07% |
| Sleeping-cell suspects (A5) | MH4497-1, MH4991-2, MH5942-2, MH6520-1, MH6679-3, MH9276-1 |
| Traffic after late rows (A6) | 70,208.04 GB |
| Unplanned incidents with the new rule (A7) | 21 |

The late file contained 90 readings: 69 filled missing cell/time slots and 21 replaced older readings. The corrected checkpoint has 272,349 readings. It carries 70,208,036,333,396 bytes, or 70,208.04 decimal GB. With the new rule there are 26 site incidents in total: 21 unplanned and 5 planned.

The counters show when and where the cells went down; they do not identify a physical root cause. In the original feed’s last observed night, MH6115 lost sectors 1 and 2 for 60 minutes. MH7248 and MH7262 each lost all three sectors.

## Run it

Use Python 3.11 or later. No packages need to be installed. From the repository root, put the supplied files in a local data folder:

~~~
data/
  cells.csv
  kpi_5min.csv
  maintenance.csv
~~~

Build the original 48-hour report with four workers:

~~~cmd
python handover.py run --data "data" --workers 4
~~~

If you have the late correction file, put it in the data folder and apply it to the saved checkpoint:

~~~cmd
python handover.py apply-late --late "data\kpi_late.csv" --workers 4
~~~

The correction command reads the small late file and updates the existing SQLite checkpoint. It does not reread the original KPI feed. Each late ingest sequence is recorded, so rerunning the same correction file is safe. If the late file is on your Desktop, use:

~~~cmd
python handover.py apply-late --late "%USERPROFILE%\Desktop\kpi_late.csv" --workers 4
~~~

Start the local web console:

~~~cmd
python handover.py serve
~~~

Leave that terminal open and visit http://127.0.0.1:8765. The timeline opens in a readable 24-cell detail view. Use its view selector for the 480-cell overview, search for a cell or site, and switch between UTC and IST.

To save a self-contained HTML copy that works offline, run this after building the report:

~~~cmd
python handover.py export --out "build\handover.html"
~~~

Open build\handover.html in a browser. The JSON API is available at /api/handover and /api/summary. Every JSON response includes the required top-level handover_ref value, NOC-9024.

To recalculate incidents from a saved checkpoint without rereading the CSV, use:

~~~cmd
python handover.py replay --min-down-intervals 3
~~~

Run the focused rule tests with:

~~~cmd
python -m unittest -v
~~~

Running the initial command again creates a fresh baseline checkpoint. Apply the late file again afterward if you need the corrected result.

## How the pipeline works

**feed.py** reads the large CSV as a stream. It makes batches of 2,048 rows, converts timestamps and numbers in worker processes, and keeps at most two batches per worker in flight. This backpressure bounds the parsing queue. A single SQLite writer stores the results, so the raw feed never has to be loaded into memory all at once.

Each reading is keyed by cell and five-minute slot. If a duplicate arrives, the SQL upsert replaces the stored reading only when its ingest_seq is higher. That makes the winner independent of batch boundaries. Cell inventory and maintenance windows are stored in the same checkpoint. Invalid timestamps, unknown cells, empty feeds, and readings outside the requested 48-hour period are rejected.

**detection.py** reads the checkpoint one cell at a time, in time order. It produces the traffic series, status timeline, PRB mean, incidents, and sleeping-cell evidence.

**handover.py** ties the pieces together. Its commands build or update the checkpoint, rerun detection, start the local API, and export a single-file dashboard. The build writes to a temporary database first, then publishes the finished checkpoint in one step.

The browser files live in **web/**. The page shows network totals, a traffic chart, incidents grouped by site, the cell timeline, and the evidence behind each sleeping-cell suspect. The timeline uses one tile per five-minute slot. Its detail view groups three sector rows at each site; the overview and time-range controls help scan the whole network. Event and suspect links jump to the relevant cells.

## Rules behind the numbers

**Traffic.** The downlink counter is an odometer. The first reading for a cell contributes zero. Later readings contribute the difference from the previous observed reading. If the counter falls, the cell restarted, so the new counter value is used as traffic. If a reading is missing, the next observed counter is still compared with the previous observed counter; that delta is counted at the later reading.

**Outages.** Only a reading with avail_sec equal to zero is down. Missing data is shown as missing, not as an outage. Consecutive down slots are grouped into cell runs. The original rule required two slots; the change request requires three.

**Site incidents and maintenance.** Cell outage runs at one site are merged when their time ranges overlap, including transitive overlaps. Time ranges use an exclusive end, so incidents that only touch at an endpoint stay separate. A merged incident is planned only when one approved maintenance window for that site contains the whole incident. The maintenance timestamps are India time and are converted before comparison.

**PRB.** The dictionary says BRAVO reports a ratio and CHARLIE reports a percentage. The data shows the reverse. All 183 BRAVO cells have readings above 85, consistent with percentages. Across the 81 CHARLIE cells, the largest raw value is 0.995, consistent with a ratio. The code therefore leaves ALPHA and BRAVO values as percentages and multiplies CHARLIE values by 100. Empty PRB values are left out of the average. After the late rows, 270,952 readings contribute to the 42.07% mean.

**Sleeping cells.** A suspect must have at least six consecutive day-two slots with full availability, zero traffic delta, and zero connected users. The same clock-time period on day one must have enough comparable readings, and at least 80% of those readings must show prior demand of 10 MB or more and five or more users. Gaps and counter deltas that span gaps cannot prove a five-minute comparison. This deliberately conservative check avoids flagging a cell that is regularly quiet at that time.

## The dictionary correction

The PRB vendor mapping is the incorrect line in the supplied dictionary. The observed mapping is:

| Vendor | Scale in the data | Treatment |
| --- | --- | --- |
| ALPHA | Percentage | Use as-is |
| BRAVO | Percentage | Use as-is |
| CHARLIE | Ratio from 0 to 1 | Multiply by 100 |

This correction is based on the observed values, not on telecom assumptions.

## Throughput

I measured the original 277,700-row feed three times per worker setting, alternating between one and four workers. The rates below are the median across those runs on Windows with Python 3.14.6. Each timing includes worker startup, parsing, SQLite writes, analysis, report serialization, and checkpoint publication. The operating-system file cache was warm.

| Workers | Run times in seconds | Median input rows per second |
| ---: | --- | ---: |
| 1 | 5.4184, 6.6930, 4.8787 | 51,251 |
| 4 | 7.0995, 7.2907, 3.4800 | 39,115 |

Four workers were slower on this file and machine. Parsing is parallel, but SQLite has one writer and the analysis is serial. For a feed this size, process startup and coordination can cost more than they save. The command prints the throughput for each individual run so it can be measured again on another machine.

## What I left out

This is a finite-feed handover, not a production network monitor. The file is streamed during ingestion, but the dashboard is published after analysis completes. I left out live provisional updates, integration with a collector, external alert delivery, long-term retention, authentication, deployment, and high availability.

The sleeping-cell check has only one comparison day and uses conservative thresholds. It can miss shorter quiet periods or cells without enough prior-day observations. The supplied CSVs and generated SQLite checkpoint are local working data and should not be committed to the public repository.
=======
DGP1.eyJ2IjoxLCJyIjoiMjMyMTg0IiwibiI6IkppYmluIFNhanUgSm9zZXBoIiwicyI6MTc5NzIyNzU0NjQ2OSwiYSI6eyJhMSI6IjI3MjI4MCIsImEyIjoiNzAyMDcuMjAiLCJhMyI6IjIzIiwiYTQiOiI0Mi4wNyIsImE1IjoiTUg0NDk3LTEsIE1INDk5MS0yLCBNSDU5NDItMiwgTUg2NTIwLTEsIE1INjY3OS0zLCBNSDkyNzYtMSIsImE2IjoiNzAyMDguMDQiLCJhNyI6IjIxIn0sInQiOnsiYTEiOlsxNDczMTg1LDE0NzMxODVdLCJhMiI6WzE0ODUxMDYsMTQ4NTEwNl0sImEzIjpbMTQ5NzY2MiwxNDk3NjYyXSwiYTQiOlsxNTAzNzYyLDE1MDM3NjJdLCJhNSI6WzE1MTEwNDQsMTUxMTA0NF0sImE2IjpbNDE3MTc4MCw0MTcxNzgwXSwiYTciOls0MTcyMDg1LDQxNzIwODVdfSwiY3IiOjM3NzA4NDIsImciOjQyMDI3Mjh9.2sz38

# Network handover

This project turns two days of five-minute network readings into a shift handover. It processes 480 cells, keeps the best reading for each cell and time slot, calculates traffic, identifies outages, and flags cells that appear active but have stopped serving users.

The console runs locally in a browser. It uses Python’s standard library and has no login or external service dependency.

## Results

A1–A5 are from the original feed and two-interval incident rule. A6 and A7 apply the late correction file and the updated three-interval rule.

| Answer | Result |
| --- | --- |
| Clean readings (A1) | 272,280 |
| Original-feed traffic (A2) | 70,207.20 GB |
| Original unplanned site incidents (A3) | 23 |
| Mean PRB (A4) | 42.07% |
| Sleeping-cell suspects (A5) | MH4497-1, MH4991-2, MH5942-2, MH6520-1, MH6679-3, MH9276-1 |
| Traffic after late rows (A6) | 70,208.04 GB |
| Unplanned incidents with the new rule (A7) | 21 |

The late file contained 90 readings: 69 filled missing cell/time slots and 21 replaced older readings. The corrected checkpoint has 272,349 readings. It carries 70,208,036,333,396 bytes, or 70,208.04 decimal GB. With the new rule there are 26 site incidents in total: 21 unplanned and 5 planned.

The counters show when and where the cells went down; they do not identify a physical root cause. In the original feed’s last observed night, MH6115 lost sectors 1 and 2 for 60 minutes. MH7248 and MH7262 each lost all three sectors.

## Run it

Use Python 3.11 or later. No packages need to be installed. From the repository root, put the supplied files in a local data folder:

~~~
data/
  cells.csv
  kpi_5min.csv
  maintenance.csv
~~~

Build the original 48-hour report with four workers:

~~~cmd
python handover.py run --data "data" --workers 4
~~~

If you have the late correction file, put it in the data folder and apply it to the saved checkpoint:

~~~cmd
python handover.py apply-late --late "data\kpi_late.csv" --workers 4
~~~

The correction command reads the small late file and updates the existing SQLite checkpoint. It does not reread the original KPI feed. Each late ingest sequence is recorded, so rerunning the same correction file is safe. If the late file is on your Desktop, use:

~~~cmd
python handover.py apply-late --late "%USERPROFILE%\Desktop\kpi_late.csv" --workers 4
~~~

Start the local web console:

~~~cmd
python handover.py serve
~~~

Leave that terminal open and visit http://127.0.0.1:8765. The timeline opens in a readable 24-cell detail view. Use its view selector for the 480-cell overview, search for a cell or site, and switch between UTC and IST.

To save a self-contained HTML copy that works offline, run this after building the report:

~~~cmd
python handover.py export --out "build\handover.html"
~~~

Open build\handover.html in a browser. The JSON API is available at /api/handover and /api/summary. Every JSON response includes the required top-level handover_ref value, NOC-9024.

To recalculate incidents from a saved checkpoint without rereading the CSV, use:

~~~cmd
python handover.py replay --min-down-intervals 3
~~~

Run the focused rule tests with:

~~~cmd
python -m unittest -v
~~~

Running the initial command again creates a fresh baseline checkpoint. Apply the late file again afterward if you need the corrected result.

## How the pipeline works

**feed.py** reads the large CSV as a stream. It makes batches of 2,048 rows, converts timestamps and numbers in worker processes, and keeps at most two batches per worker in flight. This backpressure bounds the parsing queue. A single SQLite writer stores the results, so the raw feed never has to be loaded into memory all at once.

Each reading is keyed by cell and five-minute slot. If a duplicate arrives, the SQL upsert replaces the stored reading only when its ingest_seq is higher. That makes the winner independent of batch boundaries. Cell inventory and maintenance windows are stored in the same checkpoint. Invalid timestamps, unknown cells, empty feeds, and readings outside the requested 48-hour period are rejected.

**detection.py** reads the checkpoint one cell at a time, in time order. It produces the traffic series, status timeline, PRB mean, incidents, and sleeping-cell evidence.

**handover.py** ties the pieces together. Its commands build or update the checkpoint, rerun detection, start the local API, and export a single-file dashboard. The build writes to a temporary database first, then publishes the finished checkpoint in one step.

The browser files live in **web/**. The page shows network totals, a traffic chart, incidents grouped by site, the cell timeline, and the evidence behind each sleeping-cell suspect. The timeline uses one tile per five-minute slot. Its detail view groups three sector rows at each site; the overview and time-range controls help scan the whole network. Event and suspect links jump to the relevant cells.

## Rules behind the numbers

**Traffic.** The downlink counter is an odometer. The first reading for a cell contributes zero. Later readings contribute the difference from the previous observed reading. If the counter falls, the cell restarted, so the new counter value is used as traffic. If a reading is missing, the next observed counter is still compared with the previous observed counter; that delta is counted at the later reading.

**Outages.** Only a reading with avail_sec equal to zero is down. Missing data is shown as missing, not as an outage. Consecutive down slots are grouped into cell runs. The original rule required two slots; the change request requires three.

**Site incidents and maintenance.** Cell outage runs at one site are merged when their time ranges overlap, including transitive overlaps. Time ranges use an exclusive end, so incidents that only touch at an endpoint stay separate. A merged incident is planned only when one approved maintenance window for that site contains the whole incident. The maintenance timestamps are India time and are converted before comparison.

**PRB.** The dictionary says BRAVO reports a ratio and CHARLIE reports a percentage. The data shows the reverse. All 183 BRAVO cells have readings above 85, consistent with percentages. Across the 81 CHARLIE cells, the largest raw value is 0.995, consistent with a ratio. The code therefore leaves ALPHA and BRAVO values as percentages and multiplies CHARLIE values by 100. Empty PRB values are left out of the average. After the late rows, 270,952 readings contribute to the 42.07% mean.

**Sleeping cells.** A suspect must have at least six consecutive day-two slots with full availability, zero traffic delta, and zero connected users. The same clock-time period on day one must have enough comparable readings, and at least 80% of those readings must show prior demand of 10 MB or more and five or more users. Gaps and counter deltas that span gaps cannot prove a five-minute comparison. This deliberately conservative check avoids flagging a cell that is regularly quiet at that time.

## The dictionary correction

The PRB vendor mapping is the incorrect line in the supplied dictionary. The observed mapping is:

| Vendor | Scale in the data | Treatment |
| --- | --- | --- |
| ALPHA | Percentage | Use as-is |
| BRAVO | Percentage | Use as-is |
| CHARLIE | Ratio from 0 to 1 | Multiply by 100 |

This correction is based on the observed values, not on telecom assumptions.

## Throughput

I measured the original 277,700-row feed three times per worker setting, alternating between one and four workers. The rates below are the median across those runs on Windows with Python 3.14.6. Each timing includes worker startup, parsing, SQLite writes, analysis, report serialization, and checkpoint publication. The operating-system file cache was warm.

| Workers | Run times in seconds | Median input rows per second |
| ---: | --- | ---: |
| 1 | 5.4184, 6.6930, 4.8787 | 51,251 |
| 4 | 7.0995, 7.2907, 3.4800 | 39,115 |

Four workers were slower on this file and machine. Parsing is parallel, but SQLite has one writer and the analysis is serial. For a feed this size, process startup and coordination can cost more than they save. The command prints the throughput for each individual run so it can be measured again on another machine.

## What I left out

This is a finite-feed handover, not a production network monitor. The file is streamed during ingestion, but the dashboard is published after analysis completes. I left out live provisional updates, integration with a collector, external alert delivery, long-term retention, authentication, deployment, and high availability.

The sleeping-cell check has only one comparison day and uses conservative thresholds. It can miss shorter quiet periods or cells without enough prior-day observations. The supplied CSVs and generated SQLite checkpoint are local working data and should not be committed to the public repository.
>>>>>>> 5a0d173 (Improve cell timeline readability)
