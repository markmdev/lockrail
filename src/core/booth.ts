import { ATTRACT_LOOP_MS, ATTRACT_SCHEDULE, ATTRACT_SCRIPT } from './attract.ts';
import { IDLE_MS, RESULTS_INPUT_GUARD_MS, RUN_MS } from './rules.ts';
import { Run } from './run.ts';
import type { Director, Press, RunEvent } from './types.ts';

export type Phase = 'attract' | 'playing' | 'results';
export type PhaseReason = 'boot' | 'start' | 'replay' | 'idle' | 'hidden' | 'complete' | 'results-timeout';

export interface KioskBest {
  score: number;
  streak: number;
}

export interface ScoreStore {
  read(): KioskBest;
  write(best: KioskBest): void;
}

export interface ResultsCard {
  seed: number;
  score: number;
  bestStreak: number;
  stops: number;
  beats: number;
  kioskBest: KioskBest;
  newBest: boolean;
}

export type BoothEvent =
  | (RunEvent & { session: number; demo: boolean })
  | { type: 'phase'; at: number; from: Phase; to: Phase; reason: PhaseReason; session: number };

export interface BoothOptions {
  director: Director;
  nextSeed: () => number;
  store: ScoreStore;
}

export class Booth {
  phase: Phase = 'attract';
  phaseAt: number;
  session = 0;
  run: Run | null = null;
  runStart = 0;
  lastInputAt = 0;
  demo: Run;
  demoStart: number;
  results: ResultsCard | null = null;
  best: KioskBest;
  private demoCursor = 0;
  private readonly opts: BoothOptions;

  constructor(opts: BoothOptions, t: number) {
    this.opts = opts;
    this.best = opts.store.read();
    this.phaseAt = t;
    this.demoStart = t;
    this.demo = new Run(ATTRACT_SCHEDULE, ATTRACT_LOOP_MS);
  }

  runTime(t: number): number {
    return Math.min(Math.max(t - this.runStart, 0), RUN_MS);
  }

  demoTime(t: number): number {
    return t - this.demoStart;
  }

  press(press: Press, t: number): BoothEvent[] {
    const events = this.tick(t);
    switch (this.phase) {
      case 'attract':
        this.startRun(t, 'start', events);
        break;
      case 'results':
        if (t - this.phaseAt >= RESULTS_INPUT_GUARD_MS) this.startRun(t, 'replay', events);
        break;
      case 'playing':
        if (press === 'start') break;
        this.lastInputAt = t;
        this.tag(this.run!.call(press, t - this.runStart), false, events);
        break;
    }
    return events;
  }

  tick(t: number): BoothEvent[] {
    const events: BoothEvent[] = [];
    for (;;) {
      if (this.phase === 'attract') {
        this.tickDemo(t, events);
        return events;
      }
      if (this.phase === 'results') {
        const resetAt = this.phaseAt + IDLE_MS;
        if (t < resetAt) return events;
        this.enterAttract(resetAt, 'results-timeout', events);
        continue;
      }
      const run = this.run!;
      const idleAt = this.lastInputAt + IDLE_MS;
      const endAt = this.runStart + run.length;
      if (t < idleAt && t < endAt) {
        this.tag(run.advance(t - this.runStart), false, events);
        return events;
      }
      if (idleAt < endAt) {
        this.tag(run.advance(idleAt - this.runStart), false, events);
        this.enterAttract(idleAt, 'idle', events);
        continue;
      }
      this.tag(run.advance(run.length), false, events);
      this.enterResults(endAt, events);
    }
  }

  hide(t: number): BoothEvent[] {
    const events: BoothEvent[] = [];
    this.enterAttract(t, 'hidden', events);
    return events;
  }

  private tickDemo(t: number, events: BoothEvent[]): void {
    while (t - this.demoStart >= ATTRACT_LOOP_MS) {
      this.tag(this.demo.advance(ATTRACT_LOOP_MS), true, events);
      this.demoStart += ATTRACT_LOOP_MS;
      this.demo = new Run(ATTRACT_SCHEDULE, ATTRACT_LOOP_MS);
      this.demoCursor = 0;
    }
    const dt = t - this.demoStart;
    while (this.demoCursor < ATTRACT_SCRIPT.length && ATTRACT_SCRIPT[this.demoCursor]!.at <= dt) {
      const step = ATTRACT_SCRIPT[this.demoCursor++]!;
      this.tag(this.demo.call(step.call, step.at), true, events);
    }
    this.tag(this.demo.advance(dt), true, events);
  }

  private startRun(t: number, reason: PhaseReason, events: BoothEvent[]): void {
    const seed = this.opts.nextSeed();
    const from = this.phase;
    this.session += 1;
    this.phase = 'playing';
    this.phaseAt = t;
    this.runStart = t;
    this.lastInputAt = t;
    this.results = null;
    this.run = new Run(this.opts.director.schedule(seed));
    events.push({ type: 'phase', at: t, from, to: 'playing', reason, session: this.session });
  }

  private enterResults(t: number, events: BoothEvent[]): void {
    const run = this.run!;
    const prev = this.best;
    const newBest = run.score > prev.score;
    const best = { score: Math.max(prev.score, run.score), streak: Math.max(prev.streak, run.bestStreak) };
    if (best.score !== prev.score || best.streak !== prev.streak) {
      this.opts.store.write(best);
      this.best = best;
    }
    this.results = {
      seed: run.schedule.seed,
      score: run.score,
      bestStreak: run.bestStreak,
      stops: run.stops(),
      beats: run.schedule.beats.length,
      kioskBest: this.best,
      newBest,
    };
    this.phase = 'results';
    this.phaseAt = t;
    events.push({ type: 'phase', at: t, from: 'playing', to: 'results', reason: 'complete', session: this.session });
  }

  private enterAttract(t: number, reason: PhaseReason, events: BoothEvent[]): void {
    const from = this.phase;
    this.session += 1;
    this.phase = 'attract';
    this.phaseAt = t;
    this.run = null;
    this.results = null;
    this.demoStart = t;
    this.demo = new Run(ATTRACT_SCHEDULE, ATTRACT_LOOP_MS);
    this.demoCursor = 0;
    events.push({ type: 'phase', at: t, from, to: 'attract', reason, session: this.session });
  }

  private tag(list: RunEvent[], demo: boolean, out: BoothEvent[]): void {
    for (const e of list) out.push({ ...e, session: this.session, demo });
  }
}
