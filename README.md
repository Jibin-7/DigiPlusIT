DGP1.eyJ2IjoxLCJyIjoiMjMyMTg0IiwibiI6IkppYmluIFNhanUgSm9zZXBoIiwicyI6MTc5NzIyNzU0NjQ2OSwiYSI6eyJhMSI6IjI3MjI4MCIsImEyIjoiNzAyMDcuMjAiLCJhMyI6IjIzIiwiYTQiOiI0Mi4wNyIsImE1IjoiTUg0NDk3LTEsIE1INDk5MS0yLCBNSDU5NDItMiwgTUg2NTIwLTEsIE1INjY3OS0zLCBNSDkyNzYtMSIsImE2IjoiNzAyMDguMDQiLCJhNyI6IjIxIn0sInQiOnsiYTEiOlsxNDczMTg1LDE0NzMxODVdLCJhMiI6WzE0ODUxMDYsMTQ4NTEwNl0sImEzIjpbMTQ5NzY2MiwxNDk3NjYyXSwiYTQiOlsxNTAzNzYyLDE1MDM3NjJdLCJhNSI6WzE1MTEwNDQsMTUxMTA0NF0sImE2IjpbNDE3MTc4MCw0MTcxNzgwXSwiYTciOls0MTcyMDg1LDQxNzIwODVdfSwiY3IiOjM3NzA4NDIsImciOjYwMTI2MDF9.1x3f8nf

# Night shift handover

Before the late rows and rule change, the original feed contained **70,207.20 GB** of downlink traffic and **23 unplanned site incidents** under the original two-interval threshold. Five further site incidents fit fully within approved maintenance windows. The six A5 suspects stayed available with no traffic when they had served users the previous day.

## Last night in the original feed

The final observed night runs from **8 December 18:00 to 9 December 05:30 IST**, when the feed ends. Six unplanned incidents started during that period. The longest affected sectors 1 and 2 at MH6115 for 60 minutes. MH7248 and MH7262 each lost all three sectors. The counters establish the affected cells and times. They do not identify the physical cause.

| Site | Start (IST) | End (IST) | Duration | Affected sectors |
| --- | --- | --- | ---: | --- |
| MH5586 | 8 Dec 18:15 | 8 Dec 19:10 | 55 min | 1 |
| MH6115 | 8 Dec 21:50 | 8 Dec 22:50 | 60 min | 1, 2 |
| MH7248 | 8 Dec 21:55 | 8 Dec 22:20 | 25 min | 1, 2, 3 |
| MH9548 | 8 Dec 23:20 | 9 Dec 00:00 | 40 min | 3 |
| MH9546 | 9 Dec 00:05 | 9 Dec 00:55 | 50 min | 1 |
| MH7262 | 9 Dec 02:00 | 9 Dec 02:35 | 35 min | 1, 2, 3 |

MH4309 and MH7701 also went down that night. Their outages fit within tickets CHG-71304 and CHG-92834 respectively.

## Answers

| Answer | Result |
| --- | --- |
| A1 · clean readings | 272280 |
| A2 · total traffic in decimal GB | 70207.20 |
| A3 · unplanned site incidents | 23 |
| A4 · mean PRB percentage | 42.07 |
| A5 · sleeping-cell suspects | MH4497-1, MH4991-2, MH5942-2, MH6520-1, MH6679-3, MH9276-1 |
| A6 · traffic after late rows, GB | 70208.04 |
| A7 · unplanned incidents with three-interval rule | 21 |

The original 277,700 arrivals included 5,420 superseded rows. The 90 late arrivals supplied 69 previously missing cell/interval pairs and replaced 21 existing readings under R1. The updated checkpoint has 272,349 clean readings. The 83 observed counter decreases use the restart rule. The updated exact byte total is 70,208,036,333,396.

## Change request

Apply the small correction feed to the saved clean checkpoint, then group three consecutive down intervals instead of two. For example, when the CSV is in a local `data` directory, run:

```sh
python handover.py apply-late --db build/feed.sqlite --late data/kpi_late.csv --workers 4
```

On Windows Command Prompt with the late CSV on the Desktop, use:

```cmd
python handover.py apply-late --late "%USERPROFILE%\Desktop\kpi_late.csv" --workers 4
```

This reads the 90-row correction feed and updates the existing SQLite checkpoint. It does not reread `kpi_5min.csv`. Repeating this command is safe because each late ingest sequence is recorded. The report gives **70,208.04 GB** and **21 unplanned site incidents**.

## Run locally

Use Python 3.11 or later. The pipeline, console and tests use the standard library. Put the original three files together in any local directory. Run these commands from the repository root, substituting the directory that contains your CSVs for `data`.

```sh
python handover.py run --data "data" --workers 4
python handover.py serve
```

Open the [local console](http://127.0.0.1:8765). On Windows PowerShell, the build command for files on the Desktop is `python handover.py run --data "$env:USERPROFILE/Desktop" --workers 4`. The default start is 7 December 2026 00:00 UTC and the default duration is 48 hours.

The timeline covers all 480 cells. Choose 24 rows per page to inspect individual cells, or select a site or cell from either table. Hover, tap, or use the arrow keys on the map for the exact interval and state. The time-zone selector switches the displayed timestamps between UTC and IST.

```sh
python -m unittest -v
python handover.py export --out build/handover.html
python handover.py replay
```

The exported HTML opens offline. Replay applies the current detection rules to the saved clean counters in `build/feed.sqlite`. To preserve a baseline before applying a rule change, copy the checkpoint and pass the copy to `replay --db`. A change to the winning-row policy requires a fresh CSV run. The full report is at `/api/handover` and the five baseline answers are at `/api/summary`. Both return the top-level handover reference `NOC-9024`.

## Streaming and detection

- **Arrival order.** A CSV reader sends batches of 2,048 records to a process pool for timestamp and numeric conversion. The reader keeps at most two submitted batches per worker in flight. A single SQLite writer retains the highest ingest sequence for each cell and timestamp, including duplicates in different batches. Disk storage accepts the full two-hour lateness bound. At end of feed the reader has seen every correction.
- **Time order.** A primary-key index supplies readings one cell at a time in timestamp order. Each first reading contributes zero. A falling counter contributes its new value. Across a gap, the next reading still uses the preceding observed counter. The traffic chart assigns the full delta to the interval of the later reading.
- **Outages.** Only zero available seconds marks an observed down slot. A gap or a positive reading ends the run. The original calculation required two consecutive slots. The change request raises this to three. The site merge takes the transitive union of overlapping half-open intervals. Two incidents that only touch at an endpoint remain separate. One approved window for the same site must contain the entire merged interval, including its last five minutes. Window timestamps are converted from IST before comparison.
- **PRB.** The mean weights every clean nonempty reading equally. There are 270,883 such readings and 1,397 empty values.
- **Sleeping cells.** A candidate needs six consecutive day-2 slots with 300 available seconds, zero bytes and zero connected users. At least 80% of that run must have comparable observations one day earlier. At least 80% of those observations must show five or more users and at least 10 MB per slot. First readings and deltas spanning a gap cannot establish a five-minute baseline. Gaps split candidate periods. This conservative method can miss shorter incidents or cells with sparse baselines.

| Cell | Confirmed silent minutes on day 2 | Day 1 GB in matched slots |
| --- | ---: | ---: |
| MH4497-1 | 210 | 17.53 |
| MH4991-2 | 235 | 32.26 |
| MH5942-2 | 210 | 9.68 |
| MH6520-1 | 250 | 42.58 |
| MH6679-3 | 245 | 27.25 |
| MH9276-1 | 210 | 5.57 |

For example, MH6520-1 was fully available for 50 consecutive empty intervals from 06:00 to 10:10 UTC on 8 December. Those same 50 intervals carried 42.58 GB a day earlier, with a median of 97 connected users. MH6312-2 went quiet at the same time on both days and failed the prior-demand test.

## Dictionary correction

The dictionary assigns ratio reporting to BRAVO. The observed scales are **ALPHA percentage, BRAVO percentage and CHARLIE ratio**. Across all 81 CHARLIE cells the largest raw value was 0.995. All 183 BRAVO cells recorded a value above 85. Multiplying CHARLIE by 100 yields a peak of 99.5%, consistent with the other vendors. The conversion uses the vendor for every reading, including low percentage values.

| Vendor | Clean nonempty PRB samples | Raw samples above 1 | Raw maximum | Multiplier |
| --- | ---: | ---: | ---: | ---: |
| ALPHA | 121,411 | 121,258 | 99.5 | 1 |
| BRAVO | 104,108 | 103,942 | 99.5 | 1 |
| CHARLIE | 45,364 | 0 | 0.995 | 100 |

## Measured throughput

Three alternating runs per configuration on Windows with Python 3.14.6 and the supplied 277,700-row file. Each run rebuilt a fresh checkpoint from the CSVs, including worker startup, cleaning, disk writes, detection, serialization and checkpoint publication. The OS file cache was left warm. The rate divides arriving rows by elapsed wall time.

| Workers | Elapsed seconds for each run | Median rows/s |
| ---: | --- | ---: |
| 1 | 5.4184, 6.6930, 4.8787 | 51,251 |
| 4 | 7.0995, 7.2907, 3.4800 | 39,115 |

Both configurations returned identical answers on every run. Four processes had lower median throughput on this machine. Parsing runs in parallel, while the database writer and per-cell analysis run serially. Repeat the run commands with `--workers 1` and `--workers 4` to measure on another machine.

## Scope and cuts

This is a finite-feed replay. It publishes one complete handover at end of input. I cut continuously provisional results, external alert delivery and long-term storage management. Sleep evidence uses the one comparison day available. The checkpoint and offline console stay local. The public repository contains the source, tests, run instructions and aggregate findings.
