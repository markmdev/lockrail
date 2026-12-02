# Lockrail: choosing the beat director with a locked, reproducible bakeoff

**Question:** can a new player tell a fake from the real rush without the game turning into a coin flip for guessers?

**Answer we shipped:** Director A, the seeded shuffle. Director B, a constraint scheduler, passed every safety check but did not buy the novice gain our locked rule demands. We report the tie as a tie.

## What was compared

Both directors produce a schedule of beats for one 60-second run from a seed. Everything else is shared and unchanged: the game core (`src/core`), scoring, rules, renderer, cue art, sounds, and the per-beat geometry (`buildBeat` in `src/director/director-a.ts`, including the lock-window ramp from 1,600 ms down to the 700 ms floor).

| | Director A (`src/director/director-a.ts`) | Director B (`src/director/director-b.ts`) |
| --- | --- | --- |
| Template choice | Seeded shuffle of a 12-card deck of 5 hand-made beat types | Same deck, drawn under constraints: at most 2 same commit side in a row, at most 2 same beat type in a row, at most 3 in a row where the first thing to move is (or isn't) the real side |
| Spacing | Fixed gap per tempo band (1,150 → 900 ms) | Four phase budgets (teach ends by 13.0 s, build by 28.0 s, press by 42.5 s, peak fills to 59.4 s). Each beat reserves breathing room after it, larger after the beats players most often miss (150 ms after a clean beat up to 450 ms after a late bait). Leftover peak time is spread over the gaps with seeded jitter, capped at +900 ms per gap |
| Opening | Clean commit locking at 2.0 s, then a feint | Same |

A static schedule can't see the player's actual mistakes, so B's "post-mistake" room is reserved after the beat types where mistakes are most likely, not after a live miss.

## The evaluator

- **Seeds.** `eval/seed-manifest.json`, generated once by `scripts/make-manifest.ts` from master seed `0x5eed2026`: 200 tuning seeds and 1,000 disjoint holdout seeds. SHA-256 for each list is pinned in `scripts/manifest.ts`, and loading fails if either list changes. B was authored against the tuning seeds only. The holdout comparison was run once, after B was frozen.
- **Same core, deterministic clock.** Every seed runs through the real booth state machine (`Booth` → `Run`), from Attract through Start to Results at 60.000 s, with time stepped from outside. Each run is replayed at two frame cadences (16.67 ms and 7 ms ticks) and the full event log is hashed; any difference counts as a nondeterministic replay.
- **Paired bots.** Four policies (`src/director/policies.ts`) play every seed for both directors. Each policy's random stream is seeded from the seed and the policy name, so A and B see the same random reaction draws in the same order.

| Bot | What it does |
| --- | --- |
| impatient | Slams the side that moved first, as soon as it moves |
| first-movement | Waits for the lock tick, then slams the side that moved first |
| novice | Reads the cue correctly, waits for the lock, reacts with a lognormal delay (median 520 ms, σ 0.3, clamped 230–1,600 ms) |
| near-perfect | Reads the cue, reacts in 170–230 ms |

- **Safety gate** (`src/director/evaluate.ts`, `src/director/report.ts`). A director fails if any of the 1,000 schedules has an overlapping beat, a beat outside the run, a lock window under 700 ms, an opening window under 1.4 s, a decoy alive at lock, a spare open in the opening beats, a late first stop, too few beats or missing fake variety; or if any schedule or replay is nondeterministic; or if any run misses Results at exactly 60.000 s; or if anything but Results writes a score.
- **Locked selection rule** (`src/director/bakeoff.ts`, tested in `test/bakeoff.test.ts`). With both safe, ship B only if the 10th percentile of per-seed novice correct-call rates rises by at least 10 percentage points over A, and the mean first-movement correct rate rises by no more than 3 points. If only one is safe, ship it, without claiming an uplift. If neither is safe, reject both.

## Negative controls

The harness has to catch broken schedules before its passes mean anything. Each control sabotages a real director on all 1,000 holdout seeds:

| Control | Result |
| --- | --- |
| B with beat 9's window cut to 640 ms | **FAIL** · `window-below-floor` on 1,000 / 1,000 seeds |
| B with beat 5 pulled to start 200 ms before beat 4's gate | **FAIL** · `overlap` on 1,000 / 1,000 |
| A with its final gate pushed to 60.1 s | **FAIL** · `out-of-run` on 1,000 / 1,000 |

Unit tests add single-schedule controls for a 1.2 s opening window, a decoy still alive at lock, an early spare and a late first stop, plus boundary cases for the selection rule (exactly +10 pp ships B; +9.9 pp or a +3.1 pp guesser lift ships A).

## Results on 1,000 holdout seeds

| Metric | A | B | B − A |
| --- | ---: | ---: | ---: |
| Safety gate | PASS | PASS | |
| Overlaps · out-of-run · windows < 700 ms | 0 · 0 · 0 | 0 · 0 · 0 | |
| Nondeterministic replays (of 8,000) | 0 | 0 | |
| Beats per run | 17–18 (mean 17.08) | 15–16 (mean 15.77) | −1.31 |
| **Novice p10 correct** (rule: ≥ +10 pp) | **88.2%** | **87.5%** | **−0.7 pp** |
| Novice mean correct | 94.8% | 95.7% | +0.9 pp |
| **First-movement mean correct** (rule: ≤ +3 pp) | **50.1%** | **51.9%** | **+1.9 pp** |
| Impatient mean correct | 0.9% | 0.9% | 0.0 pp |
| Near-perfect mean correct | 100% | 100% | 0.0 pp |
| Novice mean score | 2,875 | 2,687 | −188 |

**Verdict: ship A.** Both directors are safe. B misses the novice bar by 10.7 points, and actually lands 0.7 points lower. The first-movement guesser stays within the cap.

## What we learned

- **The tuning gain didn't survive the holdout.** On the 200 tuning seeds B looked better: novice p10 93.3% vs 88.2%, +5.1 pp. On 1,000 unseen seeds the edge went to −0.7 pp. Per-seed rates move in steps of one miss, 6–7 points each: a 15-beat run scores 93.3% with one miss and 86.7% with two, a 17-beat run 94.1% and 88.2%. On the small tuning set, B's 10th-percentile seed had one miss and A's had two. On the holdout, both had two. The +5.1 pp was one miss at one percentile, not a trend.
- **B does smooth the bad runs, a little.** Runs where the novice bot missed two or more beats fell from 212 seeds (A) to 135 (B). But B gets there partly by playing 1.3 fewer beats, mostly fewer of the shortest peak windows, which also costs about 190 points per run. That is a pacing trade-off, not a readability win, and our locked metric correctly doesn't count it as one.
- **Neither director lets guessing pay.** The first-movement guesser sits at 50–52% because fakes land on the same side and the opposite side, and the impatient bot almost never scores. Reading the shape is the only strategy that works.
- **Bots measure pacing and exploits, not fun.** The novice bot always reads the shape correctly, so its 95% is an upper bound for a real first-timer. Fresh players decide whether the game is fun.

## Reproduce

```sh
npm ci
npm test                                   # includes B's safety on all 1,000 holdout seeds and the selection rule
node scripts/eval-directors.ts --tuning    # eval/out/bakeoff-tuning.md
node scripts/eval-directors.ts             # eval/out/bakeoff-holdout.md and eval/director-bakeoff.json
```

`eval/director-bakeoff.json` holds the manifest hash, bot definitions, the rule, the verdict, both directors' full reports, the negative-control results and every paired per-seed row (beat counts, novice and first-movement correct rates for A and B). The script exits non-zero if a negative control passes or if the director wired into the game (`src/director/shipped.ts`) isn't the recorded winner, and `npm test` checks the same.

## How it was built

Director B, the bakeoff script, the selection rule, the negative controls and this write-up were produced by an AI coding agent working in this repository, then checked by the tests and evaluator above. The JetBrains workflow capture (Air worktrees, WebStorm debugging, Junie browser runs) is recorded separately and is labeled with exactly what each tool ran.
