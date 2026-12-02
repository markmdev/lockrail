# Director A vs Director B · 1000 paired holdout seeds

| Metric | A | B | B − A |
| --- | ---: | ---: | ---: |
| Safety gate | PASS | PASS | |
| Beats per run (mean) | 17.08 | 15.77 | -1.31 |
| **Novice p10 correct** (rule: ≥ +10 pp) | 88.2% | 87.5% | -0.7 pp |
| Novice mean correct | 94.8% | 95.7% | +0.9 pp |
| **First-movement mean correct** (rule: ≤ +3 pp) | 50.1% | 51.9% | +1.9 pp |
| Impatient mean correct | 0.9% | 0.9% | -0.0 pp |
| Near-perfect mean correct | 100.0% | 100.0% | +0.0 pp |

**Winner: A.** Both safe, but novice p10 gain is -0.7 pp, short of the 10 pp bar. Ship A.

### Director A · 1000 holdout seeds

Safety **PASS** · violations {} · nondeterministic schedules 0 · nondeterministic replays 0 · runs not ending at 60.000 s 0

Beats 17–18 (mean 17.08) · min window 700 ms · opening min 1400 ms · latest final gate 59390 ms · first mover is real 52.8%

| Policy | Mean correct | p10 | p50 | p90 | Mean score | Bit fake | Too early | Wrong gate | Breached |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| first-movement | 50.1% | 41.2% | 50.0% | 58.8% | 1000.4 | 0.0% | 0.0% | 44.8% | 5.2% |
| impatient | 0.9% | 0.0% | 0.0% | 5.9% | 15.8 | 63.9% | 34.9% | 0.3% | 0.0% |
| novice | 94.8% | 88.2% | 94.1% | 100.0% | 2875.2 | 0.0% | 0.0% | 0.0% | 5.2% |
| near-perfect | 100.0% | 100.0% | 100.0% | 100.0% | 3166.4 | 0.0% | 0.0% | 0.0% | 0.0% |

### Director B · 1000 holdout seeds

Safety **PASS** · violations {} · nondeterministic schedules 0 · nondeterministic replays 0 · runs not ending at 60.000 s 0

Beats 15–16 (mean 15.77) · min window 700 ms · opening min 1400 ms · latest final gate 59399 ms · first mover is real 54.1%

| Policy | Mean correct | p10 | p50 | p90 | Mean score | Bit fake | Too early | Wrong gate | Breached |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| first-movement | 51.9% | 43.8% | 50.0% | 62.5% | 931 | 0.0% | 0.0% | 43.9% | 4.2% |
| impatient | 0.9% | 0.0% | 0.0% | 6.3% | 14 | 63.1% | 35.8% | 0.2% | 0.0% |
| novice | 95.7% | 87.5% | 93.8% | 100.0% | 2687.4 | 0.0% | 0.0% | 0.0% | 4.3% |
| near-perfect | 100.0% | 100.0% | 100.0% | 100.0% | 2903.8 | 0.0% | 0.0% | 0.0% | 0.0% |
