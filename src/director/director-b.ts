import { mulberry32, shuffled, type Rng } from '../core/rng.ts';
import { RUN_END_MARGIN_MS, RUN_MS } from '../core/rules.ts';
import { firstMovement, type Beat, type Director, type Schedule, type Side, type TemplateId } from '../core/types.ts';
import { FIRST_BEAT_AT, TEMPLATE_DECK, buildBeat } from './director-a.ts';

export interface PhaseBudget {
  name: string;
  beats: number | 'fill';
  endsBy: number;
  minGap: number;
}

export const PHASE_BUDGETS: readonly PhaseBudget[] = [
  { name: 'teach', beats: 3, endsBy: 13_000, minGap: 1_150 },
  { name: 'build', beats: 4, endsBy: 28_000, minGap: 1_000 },
  { name: 'press', beats: 4, endsBy: 42_500, minGap: 950 },
  { name: 'peak', beats: 'fill', endsBy: RUN_MS - RUN_END_MARGIN_MS, minGap: 950 },
];

export const MAX_SAME_SIDE_RUN = 2;
export const MAX_SAME_TEMPLATE_RUN = 2;
export const MAX_SAME_FIRST_MOVER_RUN = 3;

export const BREATH_RESERVE_MS: Record<TemplateId, number> = {
  clean: 150,
  'feint-cross': 250,
  'feint-same': 400,
  'late-bait': 450,
  split: 350,
};

const tail = <T>(xs: readonly T[], n: number, same: (x: T) => boolean) => xs.length >= n && xs.slice(-n).every(same);

function honest(beat: Beat): boolean {
  const first = firstMovement(beat);
  return !first.tie && first.side === beat.commit.side;
}

class Planner {
  readonly beats: Beat[] = [];
  private deck: TemplateId[] = [];
  private readonly rng: Rng;

  constructor(rng: Rng) {
    this.rng = rng;
  }

  pickSide(): Side {
    const sides = this.beats.map((b) => b.commit.side);
    if (tail(sides, MAX_SAME_SIDE_RUN, (s) => s === 'L')) return 'R';
    if (tail(sides, MAX_SAME_SIDE_RUN, (s) => s === 'R')) return 'L';
    return this.rng() < 0.5 ? 'L' : 'R';
  }

  allowed(template: TemplateId, side: Side, start: number): boolean {
    const index = this.beats.length;
    if (tail(this.beats, MAX_SAME_TEMPLATE_RUN, (b) => b.template === template)) return false;
    const probe = buildBeat(index, template, side, start);
    const tells = this.beats.map(honest);
    const isTell = honest(probe);
    return !tail(tells, MAX_SAME_FIRST_MOVER_RUN, (t) => t === isTell);
  }

  pickTemplate(side: Side, start: number): TemplateId {
    const index = this.beats.length;
    if (index === 0) return 'clean';
    if (index === 1) return this.rng() < 0.5 ? 'feint-cross' : 'feint-same';
    if (this.deck.length === 0) this.deck = shuffled(TEMPLATE_DECK, this.rng);
    const at = this.deck.findLastIndex((t) => this.allowed(t, side, start));
    const fresh = at < 0 ? shuffled(TEMPLATE_DECK, this.rng).find((t) => this.allowed(t, side, start)) : null;
    if (fresh) return fresh;
    return this.deck.splice(at < 0 ? this.deck.length - 1 : at, 1)[0]!;
  }

  next(start: number): Beat {
    const side = this.pickSide();
    return buildBeat(this.beats.length, this.pickTemplate(side, start), side, start);
  }
}

export const MAX_EXTRA_GAP_MS = 900;

function spread(gaps: number[], weights: number[], slack: number, rng: Rng): number[] {
  if (slack <= 0) return gaps;
  const jittered = weights.map((w) => w * (0.85 + 0.3 * rng()));
  const total = jittered.reduce((a, b) => a + b, 0);
  return gaps.map((g, i) => g + Math.min(MAX_EXTRA_GAP_MS, Math.floor((slack * jittered[i]!) / total)));
}

function shift(beat: Beat, by: number): Beat {
  const d = beat.decoy;
  return {
    ...beat,
    start: beat.start + by,
    commit: { ...beat.commit, appear: beat.commit.appear + by, lock: beat.commit.lock + by, gate: beat.commit.gate + by },
    decoy: d && { ...d, appear: d.appear + by, hollow: d.hollow + by, burst: d.burst + by },
  };
}

function placePhase(planner: Planner, phase: PhaseBudget, phaseStart: number, rng: Rng): number {
  const from = planner.beats.length;
  const gaps: number[] = [];
  let cursor = phaseStart;
  while (phase.beats === 'fill' || planner.beats.length - from < phase.beats) {
    const beat = planner.next(cursor);
    if (phase.beats === 'fill' && beat.commit.gate > phase.endsBy) break;
    planner.beats.push(beat);
    gaps.push(phase.minGap + BREATH_RESERVE_MS[beat.template]);
    cursor = beat.commit.gate + gaps.at(-1)!;
  }
  const placed = planner.beats.slice(from);
  if (placed.length === 0) return cursor;
  const spaced = phase.beats === 'fill' ? gaps.slice(0, -1) : gaps;
  const used = placed.at(-1)!.commit.gate + (phase.beats === 'fill' ? 0 : gaps.at(-1)!);
  const widened = spread(spaced, placed.slice(0, spaced.length).map((b) => BREATH_RESERVE_MS[b.template]), phase.endsBy - used, rng);
  let t = phaseStart;
  placed.forEach((b, i) => {
    const moved = shift(b, t - b.start);
    planner.beats[from + i] = moved;
    t = moved.commit.gate + (widened[i] ?? 0);
  });
  return t;
}

export const directorB: Director = {
  id: 'B',
  schedule(seed: number): Schedule {
    const rng = mulberry32(seed ^ 0xb0b5eed);
    const planner = new Planner(rng);
    let cursor = FIRST_BEAT_AT;
    for (const phase of PHASE_BUDGETS) cursor = placePhase(planner, phase, cursor, rng);
    return { director: 'B', seed, beats: planner.beats };
  },
};
