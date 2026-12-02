# Director A vs Director B · 200 paired tuning seeds

| Metric | A | B | B − A |
| --- | ---: | ---: | ---: |
| Safety gate | PASS | PASS | |
| Beats per run (mean) | 17.11 | 15.78 | -1.33 |
| **Novice p10 correct** (rule: ≥ +10 pp) | 88.2% | 93.3% | +5.1 pp |
| Novice mean correct | 95.6% | 96.5% | +1.0 pp |
| **First-movement mean correct** (rule: ≤ +3 pp) | 50.3% | 52.0% | +1.7 pp |
| Impatient mean correct | 0.5% | 0.5% | +0.0 pp |
| Near-perfect mean correct | 100.0% | 100.0% | +0.0 pp |

**Winner: A.** Both safe, but novice p10 gain is 5.1 pp, short of the 10 pp bar. Ship A.

### Director A · 200 tuning seeds

Safety **PASS** · violations {} · nondeterministic schedules 0 · nondeterministic replays 0 · runs not ending at 60.000 s 0

Beats 17–18 (mean 17.11) · min window 700 ms · opening min 1400 ms · latest final gate 59390 ms · first mover is real 53.1%

| Policy | Mean correct | p10 | p50 | p90 | Mean score | Bit fake | Too early | Wrong gate | Breached |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| first-movement | 50.3% | 41.2% | 52.9% | 58.8% | 1004.4 | 0.0% | 0.0% | 44.1% | 5.6% |
| impatient | 0.5% | 0.0% | 0.0% | 0.0% | 9 | 63.2% | 35.9% | 0.3% | 0.0% |
| novice | 95.6% | 88.2% | 94.1% | 100.0% | 2913.8 | 0.0% | 0.0% | 0.0% | 4.4% |
| near-perfect | 100.0% | 100.0% | 100.0% | 100.0% | 3171 | 0.0% | 0.0% | 0.0% | 0.0% |

### Director B · 200 tuning seeds

Safety **PASS** · violations {} · nondeterministic schedules 0 · nondeterministic replays 0 · runs not ending at 60.000 s 0

Beats 15–16 (mean 15.78) · min window 700 ms · opening min 1400 ms · latest final gate 59399 ms · first mover is real 54.1%

| Policy | Mean correct | p10 | p50 | p90 | Mean score | Bit fake | Too early | Wrong gate | Breached |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| first-movement | 52.0% | 43.8% | 50.0% | 62.5% | 938.3 | 0.0% | 0.0% | 43.5% | 4.6% |
| impatient | 0.5% | 0.0% | 0.0% | 0.0% | 8.5 | 63.4% | 35.9% | 0.1% | 0.0% |
| novice | 96.5% | 93.3% | 100.0% | 100.0% | 2723.3 | 0.0% | 0.0% | 0.0% | 3.5% |
| near-perfect | 100.0% | 100.0% | 100.0% | 100.0% | 2906 | 0.0% | 0.0% | 0.0% | 0.0% |
