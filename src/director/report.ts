import { RUN_MS } from '../core/rules.ts';
import { firstMovement, type Director, type OutcomeKind } from '../core/types.ts';
import { checkSchedule, type ViolationCode } from './evaluate.ts';
import { POLICIES } from './policies.ts';
import { simulate } from './simulate.ts';

export const FAST_TICK_MS = 1000 / 60;
export const ALT_TICK_MS = 7;

export interface PolicySummary {
  policy: string;
  label: string;
  correctRate: { mean: number; p10: number; p50: number; p90: number; min: number };
  score: { mean: number; p10: number; p50: number; p90: number };
  outcomeShare: Record<OutcomeKind, number>;
}

export interface DirectorReport {
  director: string;
  seeds: number;
  safety: {
    violations: Partial<Record<ViolationCode, number>>;
    schedulesWithViolations: number;
    nondeterministicSchedules: number;
    nondeterministicReplays: number;
    runsEndingOffTarget: number;
    storeWritesOutsideResults: number;
    pass: boolean;
  };
  shape: {
    beats: { min: number; mean: number; max: number };
    minWindowMs: number;
    openingMinWindowMs: number;
    firstLockMs: { max: number };
    lastGateMs: { max: number };
    templateShare: Record<string, number>;
    firstMovementIsCommit: number;
  };
  policies: PolicySummary[];
  perSeed: SeedRow[];
}

export interface SeedRow {
  seed: number;
  beats: number;
  correct: Record<string, number>;
  score: Record<string, number>;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))));
  return sorted[i]!;
}

function stats(values: number[]) {
  const s = values.slice().sort((a, b) => a - b);
  const mean = s.reduce((a, b) => a + b, 0) / Math.max(1, s.length);
  return { mean, p10: quantile(s, 0.1), p50: quantile(s, 0.5), p90: quantile(s, 0.9), min: s[0] ?? 0 };
}

const round = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;

export function evaluateDirector(director: Director, seeds: readonly number[]): DirectorReport {
  const violations: Partial<Record<ViolationCode, number>> = {};
  let schedulesWithViolations = 0;
  let nondeterministicSchedules = 0;
  let nondeterministicReplays = 0;
  let runsEndingOffTarget = 0;
  let storeWritesOutsideResults = 0;
  const beatCounts: number[] = [];
  let minWindow = Infinity;
  let openingMin = Infinity;
  let firstLockMax = 0;
  let lastGateMax = 0;
  const templates: Record<string, number> = {};
  let totalBeats = 0;
  let firstIsCommit = 0;
  const perSeed: SeedRow[] = [];
  const perPolicy = new Map<string, { rates: number[]; scores: number[]; kinds: Record<string, number>; beats: number }>();

  for (const seed of seeds) {
    const schedule = director.schedule(seed);
    if (JSON.stringify(schedule) !== JSON.stringify(director.schedule(seed))) nondeterministicSchedules++;
    const found = checkSchedule(schedule);
    if (found.length) schedulesWithViolations++;
    for (const f of found) violations[f.code] = (violations[f.code] ?? 0) + 1;
    beatCounts.push(schedule.beats.length);
    schedule.beats.forEach((b, i) => {
      const w = b.commit.gate - b.commit.lock;
      minWindow = Math.min(minWindow, w);
      if (i < 3) openingMin = Math.min(openingMin, w);
      templates[b.template] = (templates[b.template] ?? 0) + 1;
      totalBeats++;
      const first = firstMovement(b);
      firstIsCommit += first.tie ? 0.5 : first.side === b.commit.side ? 1 : 0;
    });
    firstLockMax = Math.max(firstLockMax, schedule.beats[0]?.commit.lock ?? 0);
    lastGateMax = Math.max(lastGateMax, schedule.beats.at(-1)?.commit.gate ?? 0);

    const row: SeedRow = { seed, beats: schedule.beats.length, correct: {}, score: {} };
    perSeed.push(row);
    for (const policy of POLICIES) {
      const a = simulate(director, seed, policy, FAST_TICK_MS);
      const b = simulate(director, seed, policy, ALT_TICK_MS);
      if (a.hash !== b.hash || a.score !== b.score) nondeterministicReplays++;
      if (a.resultsAfterStartMs !== RUN_MS) runsEndingOffTarget++;
      if (a.storeWrites > 1) storeWritesOutsideResults++;
      const entry = perPolicy.get(policy.id) ?? { rates: [], scores: [], kinds: {}, beats: 0 };
      const rate = a.outcomes.filter((o) => o.kind === 'stopped').length / Math.max(1, a.beats);
      row.correct[policy.id] = round(rate);
      row.score[policy.id] = a.score;
      entry.rates.push(rate);
      entry.scores.push(a.score);
      for (const o of a.outcomes) entry.kinds[o.kind] = (entry.kinds[o.kind] ?? 0) + 1;
      entry.beats += a.beats;
      perPolicy.set(policy.id, entry);
    }
  }

  const count = Object.values(violations).reduce((a, b) => a + b, 0);
  const beats = stats(beatCounts);
  return {
    director: director.id,
    seeds: seeds.length,
    safety: {
      violations,
      schedulesWithViolations,
      nondeterministicSchedules,
      nondeterministicReplays,
      runsEndingOffTarget,
      storeWritesOutsideResults,
      pass: count === 0 && nondeterministicSchedules === 0 && nondeterministicReplays === 0 && runsEndingOffTarget === 0 && storeWritesOutsideResults === 0,
    },
    shape: {
      beats: { min: beats.min, mean: round(beats.mean, 2), max: beatCounts.reduce((a, b) => Math.max(a, b), 0) },
      minWindowMs: minWindow,
      openingMinWindowMs: openingMin,
      firstLockMs: { max: firstLockMax },
      lastGateMs: { max: lastGateMax },
      templateShare: Object.fromEntries(Object.entries(templates).map(([k, n]) => [k, round(n / totalBeats)])),
      firstMovementIsCommit: round(firstIsCommit / totalBeats),
    },
    policies: POLICIES.map((p) => {
      const e = perPolicy.get(p.id)!;
      const r = stats(e.rates);
      const s = stats(e.scores);
      const kinds = ['stopped', 'spare-save', 'bit-fake', 'too-early', 'wrong-gate', 'breached'] as const;
      return {
        policy: p.id,
        label: p.label,
        correctRate: { mean: round(r.mean), p10: round(r.p10), p50: round(r.p50), p90: round(r.p90), min: round(r.min) },
        score: { mean: round(s.mean, 1), p10: s.p10, p50: s.p50, p90: s.p90 },
        outcomeShare: Object.fromEntries(kinds.map((k) => [k, round((e.kinds[k] ?? 0) / Math.max(1, e.beats))])) as Record<OutcomeKind, number>,
      };
    }),
    perSeed,
  };
}
