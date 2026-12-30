"""Generate synthetic acquisition data for a fictional UK-to-Nigeria remittance app.

Every number this produces is simulated. No real company's data is used.

Outputs
  data/events.csv   raw event log (one row per event, with realistic duplicates), the input to sql/funnel.sql
  data/funnel.js    compact per-user first-event table that the dashboard reads (window.FUNNEL_DATA)

Run:  python generate_data.py
"""
import csv
import datetime as dt
import json
import math
import os
import random

SEED = 20261230
START = dt.date(2026, 7, 6)          # a Monday; 25 full install weeks
WEEKS = 25
AS_OF = dt.datetime(2026, 12, 28, 0, 0)  # snapshot time: events after this are not yet observed

STAGES = ['install', 'sign_up', 'kyc_submitted', 'kyc_verified', 'first_transfer']
CHANNELS = ['Organic', 'Referral', 'Partner code', 'Paid social', 'Out-of-home']
PLATFORMS = ['Android', 'iOS']

# Share of installs by channel, and how each channel converts relative to organic at each step.
CHANNEL_SHARE = [0.34, 0.20, 0.14, 0.22, 0.10]
STEP_MULT = {                     # sign_up, kyc_submitted, kyc_verified, first_transfer
    'Organic':      (1.00, 1.00, 1.00, 1.00),
    'Referral':     (1.12, 1.08, 1.02, 1.15),
    'Partner code': (1.05, 1.04, 1.00, 1.05),
    'Paid social':  (0.78, 0.86, 0.97, 0.80),
    'Out-of-home':  (0.88, 0.92, 1.00, 0.92),
}
BASE_P = (0.64, 0.76, 0.86, 0.66)
PLATFORM_MULT = {'Android': (1.00, 0.98, 0.98, 1.00), 'iOS': (1.04, 1.03, 1.02, 1.04)}


def daily_installs(day_index, rng):
    week = day_index // 7
    dow = day_index % 7
    base = 95 + 1.6 * week                      # slow organic growth
    base *= (0.85, 0.9, 0.95, 1.0, 1.15, 1.2, 1.05)[dow]
    return max(0, int(rng.gauss(base, base * 0.08)))


def channel_for(day_index, rng):
    week = day_index // 7
    share = list(CHANNEL_SHARE)
    if 9 <= week <= 12:          # an out-of-home campaign runs for four weeks
        share[4] *= 2.6
    if week >= 16:               # the referral programme is relaunched
        share[1] *= 1.5
    total = sum(share)
    return rng.choices(CHANNELS, weights=[s / total for s in share])[0]


def delay_days(step, rng):
    """Time from the previous stage to this one, in days."""
    if step == 0:   # sign up: most within the hour, a tail over days
        return rng.expovariate(1 / 0.05) if rng.random() < 0.8 else rng.expovariate(1 / 2.5)
    if step == 1:   # KYC documents submitted
        return rng.expovariate(1 / 0.15) if rng.random() < 0.65 else rng.expovariate(1 / 3.0)
    if step == 2:   # KYC review
        return rng.lognormvariate(math.log(0.4), 0.9)
    return rng.expovariate(1 / 0.6) if rng.random() < 0.55 else rng.expovariate(1 / 9.0)  # first transfer


def main():
    rng = random.Random(SEED)
    here = os.path.dirname(os.path.abspath(__file__))
    users, events = [], []
    uid = 0
    for d in range(WEEKS * 7):
        day = dt.datetime.combine(START + dt.timedelta(days=d), dt.time())
        for _ in range(daily_installs(d, rng)):
            uid += 1
            channel = channel_for(d, rng)
            platform = 'iOS' if rng.random() < 0.38 else 'Android'
            t = day + dt.timedelta(seconds=rng.randint(0, 86399))
            if t >= AS_OF:
                continue
            user_id = 'u%06d' % uid
            times = [t]
            for step in range(4):
                p = BASE_P[step] * STEP_MULT[channel][step] * PLATFORM_MULT[platform][step]
                if rng.random() >= min(p, 0.98):
                    break
                t = t + dt.timedelta(days=delay_days(step, rng))
                if t >= AS_OF:          # right-censored: it would happen, but not yet
                    break
                times.append(t)
            # per-user row for the dashboard: install day index, channel, platform, hours from install to each stage
            hours = [round((x - times[0]).total_seconds() / 3600, 1) for x in times[1:]]
            hours += [-1] * (4 - len(hours))
            users.append([d, CHANNELS.index(channel), PLATFORMS.index(platform)] + hours)
            # raw events, with the duplicates a real log has
            for i, x in enumerate(times):
                events.append((user_id, STAGES[i], x, channel, platform))
                if i in (1, 2) and rng.random() < 0.07:       # re-submitted sign-up / KYC forms
                    events.append((user_id, STAGES[i], x + dt.timedelta(minutes=rng.randint(1, 600)), channel, platform))
            if len(times) == 5:                                # later transfers are 'transfer', not 'first_transfer'
                for _ in range(rng.randint(0, 3)):
                    later = times[4] + dt.timedelta(days=rng.uniform(1, 40))
                    if later < AS_OF:
                        events.append((user_id, 'transfer', later, channel, platform))

    os.makedirs(os.path.join(here, 'data'), exist_ok=True)
    events.sort(key=lambda e: e[2])
    with open(os.path.join(here, 'data', 'events.csv'), 'w', newline='', encoding='utf-8') as f:
        w = csv.writer(f)
        w.writerow(['user_id', 'event_name', 'event_ts', 'channel', 'platform'])
        for e in events:
            w.writerow([e[0], e[1], e[2].strftime('%Y-%m-%d %H:%M:%S'), e[3], e[4]])

    payload = {
        'note': 'Synthetic data for a fictional remittance app. Not real company data.',
        'start': START.isoformat(), 'asOf': AS_OF.isoformat(), 'weeks': WEEKS,
        'stages': ['Install', 'Sign-up', 'KYC submitted', 'KYC verified', 'First transfer'],
        'channels': CHANNELS, 'platforms': PLATFORMS,
        'columns': ['installDay', 'channel', 'platform', 'hSignUp', 'hKycSubmitted', 'hKycVerified', 'hFirstTransfer'],
        'users': users,
    }
    with open(os.path.join(here, 'data', 'funnel.js'), 'w', encoding='utf-8') as f:
        f.write('// Generated by generate_data.py. Synthetic data; not real company data.\n')
        f.write('window.FUNNEL_DATA = ')
        json.dump(payload, f, separators=(',', ':'))
        f.write(';\n')
    reached = [sum(1 for u in users if i == 0 or u[2 + i] >= 0) for i in range(5)]
    print('%d users, %d events; reached by stage: %s' % (len(users), len(events), reached))


if __name__ == '__main__':
    main()
