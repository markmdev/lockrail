import { POINTS_SPARE, RUN_MS, stopPoints } from './rules.ts';
import type { Beat, Call, Outcome, OutcomeKind, RunEvent, Schedule, SpareState } from './types.ts';

type Cue =
  | { at: number; order: number; kind: 'appear-commit' | 'appear-decoy' | 'hollow' | 'burst' | 'lock' | 'gate'; beat: Beat }
  | { at: number; order: number; kind: 'spare-open' | 'end' };

const ORDER = { 'appear-commit': 1, 'appear-decoy': 1, hollow: 2, burst: 3, lock: 4, gate: 5, 'spare-open': 0, end: 6 } as const;

function cues(schedule: Schedule, length: number): Cue[] {
  const list: Cue[] = [];
  for (const beat of schedule.beats) {
    list.push({ at: beat.commit.appear, order: ORDER['appear-commit'], kind: 'appear-commit', beat });
    list.push({ at: beat.commit.lock, order: ORDER.lock, kind: 'lock', beat });
    list.push({ at: beat.commit.gate, order: ORDER.gate, kind: 'gate', beat });
    if (beat.decoy) {
      list.push({ at: beat.decoy.appear, order: ORDER['appear-decoy'], kind: 'appear-decoy', beat });
      list.push({ at: beat.decoy.hollow, order: ORDER.hollow, kind: 'hollow', beat });
      list.push({ at: beat.decoy.burst, order: ORDER.burst, kind: 'burst', beat });
    }
  }
  const firstSpare = schedule.beats.find((b) => b.spare);
  if (firstSpare) list.push({ at: firstSpare.start, order: ORDER['spare-open'], kind: 'spare-open' });
  list.push({ at: length, order: ORDER.end, kind: 'end' });
  return list.sort((a, b) => a.at - b.at || a.order - b.order);
}

export class Run {
  readonly schedule: Schedule;
  readonly length: number;
  readonly outcomes: (Outcome | null)[];
  t = 0;
  score = 0;
  streak = 0;
  bestStreak = 0;
  spare: SpareState = 'locked';
  ended = false;
  private readonly cues: Cue[];
  private cursor = 0;

  constructor(schedule: Schedule, length = RUN_MS) {
    this.schedule = schedule;
    this.length = length;
    this.outcomes = schedule.beats.map(() => null);
    this.cues = cues(schedule, length);
  }

  advance(t: number): RunEvent[] {
    const target = Math.min(Math.max(t, this.t), this.length);
    const events: RunEvent[] = [];
    while (this.cursor < this.cues.length && this.cues[this.cursor]!.at <= target) {
      const cue = this.cues[this.cursor++]!;
      this.fire(cue, events);
    }
    this.t = target;
    return events;
  }

  call(call: Call, t: number): RunEvent[] {
    const events = this.advance(t);
    if (this.ended) return events;
    const at = this.t;
    const beat = this.schedule.beats.find((b) => b.start <= at && at <= b.commit.gate);
    if (!beat) {
      events.push({ type: 'ignored', at, call, reason: 'no-beat' });
      return events;
    }
    if (this.outcomes[beat.index]) {
      events.push({ type: 'ignored', at, call, reason: 'already-called' });
      return events;
    }
    if (call === 'B' && this.spare !== 'ready') {
      events.push({ type: 'ignored', at, call, reason: 'spare-unavailable' });
      return events;
    }
    events.push(this.resolve(beat, call, at));
    return events;
  }

  activeBeat(t = this.t): Beat | null {
    return this.schedule.beats.find((b) => b.start <= t && t <= b.commit.gate) ?? null;
  }

  stops(): number {
    return this.outcomes.filter((o) => o?.kind === 'stopped').length;
  }

  private fire(cue: Cue, events: RunEvent[]): void {
    switch (cue.kind) {
      case 'appear-commit':
        events.push({ type: 'appear', at: cue.at, beat: cue.beat.index, role: 'commit', side: cue.beat.commit.side });
        return;
      case 'appear-decoy':
        events.push({ type: 'appear', at: cue.at, beat: cue.beat.index, role: 'decoy', side: cue.beat.decoy!.side });
        return;
      case 'hollow':
        events.push({ type: 'hollow', at: cue.at, beat: cue.beat.index, side: cue.beat.decoy!.side });
        return;
      case 'burst':
        events.push({ type: 'burst', at: cue.at, beat: cue.beat.index, side: cue.beat.decoy!.side });
        return;
      case 'lock':
        events.push({ type: 'lock', at: cue.at, beat: cue.beat.index, side: cue.beat.commit.side });
        return;
      case 'gate':
        if (!this.outcomes[cue.beat.index]) events.push(this.record(cue.beat, 'breached', null, cue.at, []));
        return;
      case 'spare-open':
        if (this.spare === 'locked') {
          this.spare = 'ready';
          events.push({ type: 'spare-open', at: cue.at });
        }
        return;
      case 'end':
        this.ended = true;
        events.push({ type: 'end', at: cue.at, score: this.score });
        return;
    }
  }

  private resolve(beat: Beat, call: Call, at: number): RunEvent {
    const locked = at >= beat.commit.lock;
    if (call === 'B') {
      this.spare = 'used';
      return this.record(beat, locked ? 'spare-save' : this.earlyKind(beat, null, at), call, at, ['L', 'R']);
    }
    if (!locked) return this.record(beat, this.earlyKind(beat, call, at), call, at, [call]);
    return this.record(beat, call === beat.commit.side ? 'stopped' : 'wrong-gate', call, at, [call]);
  }

  private earlyKind(beat: Beat, side: Call | null, at: number): OutcomeKind {
    const d = beat.decoy;
    if (!d || at < d.appear) return 'too-early';
    if (side === null) return 'bit-fake';
    if (d.side !== beat.commit.side) return side === d.side ? 'bit-fake' : 'too-early';
    return side === d.side && at < d.burst ? 'bit-fake' : 'too-early';
  }

  private record(beat: Beat, kind: OutcomeKind, call: Call | null, at: number, gates: ('L' | 'R')[]): RunEvent {
    let points = 0;
    if (kind === 'stopped') {
      this.streak += 1;
      this.bestStreak = Math.max(this.bestStreak, this.streak);
      points = stopPoints(this.streak);
    } else {
      this.streak = 0;
      if (kind === 'spare-save') points = POINTS_SPARE;
    }
    this.score += points;
    const outcome: Outcome = { beat: beat.index, kind, at, call, points, streak: this.streak };
    this.outcomes[beat.index] = outcome;
    return { type: 'outcome', at, outcome, gates };
  }
}
