-- Acquisition funnel: install -> sign-up -> KYC submitted -> KYC verified -> first transfer
-- BigQuery (GoogleSQL). Input: data/events.csv loaded as `project.dataset.events`
--   (user_id STRING, event_name STRING, event_ts TIMESTAMP, channel STRING, platform STRING)
-- Synthetic data for a fictional remittance app; the logic is what this file demonstrates.
--
-- Design choices
--   1. One stable identifier (user_id) and the FIRST occurrence of each stage per user, so re-submitted
--      forms and repeat transfers never inflate a stage.
--   2. A stage only counts if it happens after the stage before it (no out-of-order credit).
--   3. Cohorts are anchored on INSTALL date, not on the date each later event happened. Cohorting on event
--      date makes the metric track funnel speed rather than acquisition quality.
--   4. Conversion within N days is reported only for cohorts at least N days old at the snapshot
--      (right-censoring): immature cohorts are flagged, not averaged in.

DECLARE as_of TIMESTAMP DEFAULT TIMESTAMP '2026-12-28 00:00:00';

WITH first_events AS (
  -- first occurrence of each stage per user
  SELECT user_id, event_name, event_ts, channel, platform
  FROM `project.dataset.events`
  WHERE event_name IN ('install', 'sign_up', 'kyc_submitted', 'kyc_verified', 'first_transfer')
    AND event_ts < as_of
  QUALIFY ROW_NUMBER() OVER (PARTITION BY user_id, event_name ORDER BY event_ts) = 1
),

user_funnel AS (
  -- one row per installed user, with the time of each stage
  SELECT
    user_id,
    ANY_VALUE(channel)  AS channel,
    ANY_VALUE(platform) AS platform,
    MIN(IF(event_name = 'install',        event_ts, NULL)) AS install_ts,
    MIN(IF(event_name = 'sign_up',        event_ts, NULL)) AS sign_up_ts,
    MIN(IF(event_name = 'kyc_submitted',  event_ts, NULL)) AS kyc_submitted_ts,
    MIN(IF(event_name = 'kyc_verified',   event_ts, NULL)) AS kyc_verified_ts,
    MIN(IF(event_name = 'first_transfer', event_ts, NULL)) AS first_transfer_ts
  FROM first_events
  GROUP BY user_id
  HAVING install_ts IS NOT NULL
),

step_1 AS (
  -- enforce stage order: a stage only counts if every earlier stage happened before it
  SELECT * EXCEPT (sign_up_ts),
    IF(sign_up_ts >= install_ts, sign_up_ts, NULL) AS sign_up_ts
  FROM user_funnel
),

step_2 AS (
  SELECT * EXCEPT (kyc_submitted_ts),
    IF(kyc_submitted_ts >= sign_up_ts, kyc_submitted_ts, NULL) AS kyc_submitted_ts   -- NULL if sign_up_ts is NULL
  FROM step_1
),

step_3 AS (
  SELECT * EXCEPT (kyc_verified_ts),
    IF(kyc_verified_ts >= kyc_submitted_ts, kyc_verified_ts, NULL) AS kyc_verified_ts
  FROM step_2
),

ordered AS (
  SELECT * EXCEPT (first_transfer_ts),
    DATE_TRUNC(DATE(install_ts), WEEK(MONDAY)) AS install_week,
    IF(first_transfer_ts >= kyc_verified_ts, first_transfer_ts, NULL) AS first_transfer_ts
  FROM step_3
),

windowed AS (
  -- reached each stage within 14 days of install; cohort maturity for that window
  SELECT
    *,
    TIMESTAMP_DIFF(as_of, install_ts, HOUR) >= 14 * 24 AS mature_14d,
    TIMESTAMP_DIFF(sign_up_ts,        install_ts, HOUR) <= 14 * 24 AS sign_up_14d,
    TIMESTAMP_DIFF(kyc_submitted_ts,  install_ts, HOUR) <= 14 * 24 AS kyc_submitted_14d,
    TIMESTAMP_DIFF(kyc_verified_ts,   install_ts, HOUR) <= 14 * 24 AS kyc_verified_14d,
    TIMESTAMP_DIFF(first_transfer_ts, install_ts, HOUR) <= 14 * 24 AS first_transfer_14d
  FROM ordered
)

-- Funnel by install week and channel, mature cohorts only (14-day window)
SELECT
  install_week,
  channel,
  COUNT(*)                                    AS installs,
  COUNTIF(sign_up_14d)                        AS sign_ups,
  COUNTIF(kyc_submitted_14d)                  AS kyc_submitted,
  COUNTIF(kyc_verified_14d)                   AS kyc_verified,
  COUNTIF(first_transfer_14d)                 AS first_transfers,
  SAFE_DIVIDE(COUNTIF(first_transfer_14d), COUNT(*))              AS install_to_first_transfer_14d,
  SAFE_DIVIDE(COUNTIF(first_transfer_14d), COUNTIF(kyc_verified_14d)) AS verified_to_first_transfer_14d,
  APPROX_QUANTILES(TIMESTAMP_DIFF(first_transfer_ts, install_ts, MINUTE) / 1440.0, 2)[OFFSET(1)]
                                              AS median_days_to_first_transfer
FROM windowed
WHERE mature_14d
GROUP BY install_week, channel
ORDER BY install_week, channel;


-- Cohort maturity grid: share of each install week reaching a first transfer by day N,
-- left NULL where the cohort is not yet N days old (so it is never read as a low number).
WITH cohorts AS (
  SELECT
    DATE_TRUNC(DATE(install_ts), WEEK(MONDAY)) AS install_week,
    MAX(install_ts) OVER (PARTITION BY DATE_TRUNC(DATE(install_ts), WEEK(MONDAY))) AS last_install_in_week,
    TIMESTAMP_DIFF(first_transfer_ts, install_ts, HOUR) / 24.0 AS days_to_first_transfer
  FROM (
    SELECT
      user_id,
      MIN(IF(event_name = 'install', event_ts, NULL)) AS install_ts,
      MIN(IF(event_name = 'first_transfer', event_ts, NULL)) AS first_transfer_ts
    FROM `project.dataset.events`
    WHERE event_ts < as_of
    GROUP BY user_id
  )
  WHERE install_ts IS NOT NULL
)
SELECT
  install_week,
  COUNT(*) AS installs,
  day_n,
  IF(TIMESTAMP_DIFF(as_of, MAX(last_install_in_week), HOUR) >= day_n * 24,
     SAFE_DIVIDE(COUNTIF(days_to_first_transfer <= day_n), COUNT(*)),
     NULL) AS reached_first_transfer_by_day_n
FROM cohorts, UNNEST([1, 3, 7, 14, 30]) AS day_n
GROUP BY install_week, day_n
ORDER BY install_week, day_n;
