# Acquisition funnel: installs to first transfer

An interactive dashboard tracing how new installs of a fictional UK-to-Nigeria remittance app move through
sign-up and identity verification (KYC) to a first transfer, by channel, platform and install cohort.

**All data is synthetic.** The app, its channels and every figure are simulated by a seeded script. The analysis
design follows funnel work I have done on a real remittance product, but no real company data is used.

**Live dashboard:** `https://<your-github-username>.github.io/acquisition-funnel-dashboard/`

## What it shows

- **Headline:** the share of installs that make a first transfer within 7, 14 or 30 days of install.
- **Funnel:** install → sign-up → KYC submitted → KYC verified → first transfer, with step conversion and drop-off.
- **Channels:** the install-to-first-transfer rate by acquisition channel, ranked against the all-channel average.
- **Time to first transfer:** the distribution in days since install, with the median.
- **Cohort maturity grid:** the share of each install week with a first transfer by day 1, 3, 7, 14 and 30. A cell
  stays blank until the whole cohort is old enough.

You can filter by install period, conversion window, channel and platform, and every chart has a table view.

## How the numbers are built

1. **One user, one first event per stage.** Users are keyed on a single stable identifier. Only the first occurrence of
   each stage counts, so re-submitted forms and repeat transfers never inflate a stage.
2. **Stages count in order.** A stage only counts if every earlier stage happened before it.
3. **Cohorts are anchored on install date,** not on the date each later event happened. Cohorting on event date makes
   the metric track funnel speed rather than acquisition quality.
4. **Only mature cohorts are counted.** Conversion within N days uses only installs at least N days old at the
   snapshot. Younger cohorts are flagged, not averaged in.

## Files

| File | What it is |
|---|---|
| `index.html`, `app.js` | The dashboard: plain HTML, CSS and JavaScript (SVG charts, no libraries) |
| `sql/funnel.sql` | BigQuery (GoogleSQL) that builds the funnel and cohort grid from the raw event log: deduplication with `QUALIFY ROW_NUMBER()`, stage-order checks, maturity flags |
| `generate_data.py` | Seeded generator for the synthetic data |
| `data/events.csv` | Raw event log (about 64k events, with realistic duplicates); the input to the SQL |
| `data/funnel.js` | Per-user first-event table the dashboard reads |

## Run it locally

Open `index.html` in a browser. To regenerate the data (Python 3, standard library only):

```
python generate_data.py
```

Built by Chimmene Gaius-Assor.
