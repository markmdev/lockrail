import { Booth, type BoothEvent, type KioskBest, type PhaseReason, type ScoreStore } from '../core/booth.ts';
import { fnv1a } from '../core/rng.ts';
import type { Director, Outcome } from '../core/types.ts';
import { policyRng, type Policy } from './policies.ts';

export const SIM_ATTRACT_MS = 1_000;

export interface SimResult {
  seed: number;
  policy: string;
  beats: number;
  score: number;
  bestStreak: number;
  outcomes: Outcome[];
  phases: { at: number; to: string; reason: PhaseReason }[];
  resultsAfterStartMs: number | null;
  storeWrites: number;
  hash: string;
}

export function memoryStore(initial: KioskBest = { score: 0, streak: 0 }): ScoreStore & { writes: number; value: KioskBest } {
  return {
    writes: 0,
    value: initial,
    read() {
      return this.value;
    },
    write(best) {
      this.writes += 1;
      this.value = best;
    },
  };
}

export function simulate(director: Director, seed: number, policy: Policy, tickMs: number): SimResult {
  const store = memoryStore();
  const booth = new Booth({ director, nextSeed: () => seed, store }, 0);
  const log: BoothEvent[] = [];
  let t = 0;
  const advanceTo = (target: number) => {
    while (t < target) {
      t = Math.min(target, t + tickMs);
      log.push(...booth.tick(t));
    }
  };
  advanceTo(SIM_ATTRACT_MS);
  log.push(...booth.press('start', SIM_ATTRACT_MS));
  const startAt = booth.runStart;
  const plan = policy.plan(booth.run!.schedule, policyRng(seed, policy)).sort((a, b) => a.at - b.at);
  for (const p of plan) {
    if (booth.phase !== 'playing') break;
    advanceTo(startAt + p.at);
    log.push(...booth.press(p.call, startAt + p.at));
  }
  while (booth.phase === 'playing') advanceTo(t + tickMs);
  const run = booth.results;
  const phases = log.flatMap((e) => (e.type === 'phase' ? [{ at: e.at, to: e.to, reason: e.reason }] : []));
  const resultsAt = phases.find((p) => p.to === 'results')?.at ?? null;
  const outcomes = log.flatMap((e) => (e.type === 'outcome' && !e.demo ? [e.outcome] : []));
  const realLog = log.filter((e) => e.type === 'phase' || !e.demo);
  return {
    seed,
    policy: policy.id,
    beats: run?.beats ?? 0,
    score: run?.score ?? 0,
    bestStreak: run?.bestStreak ?? 0,
    outcomes,
    phases,
    resultsAfterStartMs: resultsAt === null ? null : resultsAt - startAt,
    storeWrites: store.writes,
    hash: fnv1a(JSON.stringify(realLog)),
  };
}
