import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Booth, type BoothEvent } from '../src/core/booth.ts';
import { IDLE_MS, RESULTS_INPUT_GUARD_MS, RUN_MS } from '../src/core/rules.ts';
import type { Call } from '../src/core/types.ts';
import { directorA } from '../src/director/director-a.ts';
import { memoryStore } from '../src/director/simulate.ts';

const SEED = 1234;

function booth(best = { score: 0, streak: 0 }) {
  const store = memoryStore(best);
  return { store, b: new Booth({ director: directorA, nextSeed: () => SEED, store }, 0) };
}

function tickUntil(b: Booth, from: number, to: number, step = 16): BoothEvent[] {
  const out: BoothEvent[] = [];
  for (let t = from; t <= to; t += step) out.push(...b.tick(t));
  return out;
}

function playPerfectly(b: Booth, start: number): number {
  const s = b.run!.schedule;
  let t = start;
  for (const beat of s.beats) {
    t = start + beat.commit.lock + 200;
    b.press(beat.commit.side as Call, t);
  }
  return t;
}

test('Attract runs a scripted demo forever without writing a score', () => {
  const { b, store } = booth();
  const events = tickUntil(b, 0, 10 * 60_000, 50);
  assert.equal(b.phase, 'attract');
  assert.equal(store.writes, 0);
  const firstTen = events.filter((e) => e.type === 'outcome' && e.demo && e.session === 0);
  assert.ok(firstTen.some((e) => e.type === 'outcome' && e.outcome.kind === 'stopped'));
  assert.ok(firstTen.some((e) => e.type === 'outcome' && e.outcome.kind === 'bit-fake'));
  assert.ok(events.every((e) => e.type === 'phase' || e.demo));
});

test('one input starts a run and is not spent as a call', () => {
  const { b } = booth();
  b.tick(2_000);
  b.press('L', 2_000);
  assert.equal(b.phase, 'playing');
  assert.equal(b.runStart, 2_000);
  assert.ok(b.run!.outcomes.every((o) => o === null));
});

test('a played run reaches Results at exactly 60.0 s and records a kiosk best', () => {
  const { b, store } = booth();
  b.press('start', 500);
  const last = playPerfectly(b, 500);
  tickUntil(b, last, 500 + RUN_MS - 1);
  assert.equal(b.phase, 'playing');
  b.tick(500 + RUN_MS);
  assert.equal(b.phase, 'results');
  assert.equal(b.phaseAt, 500 + RUN_MS);
  assert.equal(store.writes, 1);
  assert.equal(b.results!.newBest, true);
  assert.equal(b.results!.score, store.value.score);
  assert.equal(b.results!.bestStreak, b.run!.schedule.beats.length);
});

test('a lower score does not overwrite the kiosk best', () => {
  const { b, store } = booth({ score: 999_999, streak: 99 });
  b.press('start', 0);
  const last = playPerfectly(b, 0);
  b.tick(Math.max(last, RUN_MS));
  assert.equal(b.phase, 'results');
  assert.equal(b.results!.newBest, false);
  assert.equal(store.writes, 0);
});

test('12 s without input mid-run returns to Attract without writing a score', () => {
  const { b, store } = booth();
  b.press('start', 1_000);
  b.press('L', 5_000);
  tickUntil(b, 5_000, 5_000 + IDLE_MS - 1);
  assert.equal(b.phase, 'playing');
  const events = b.tick(5_000 + IDLE_MS);
  assert.equal(b.phase, 'attract');
  const phase = events.find((e) => e.type === 'phase');
  assert.ok(phase && phase.type === 'phase' && phase.reason === 'idle' && phase.at === 5_000 + IDLE_MS);
  assert.equal(store.writes, 0);
});

test('the idle timer starts at Start and only deliberate game inputs renew it', () => {
  const { b } = booth();
  b.press('start', 0);
  b.press('start', 8_000);
  b.tick(IDLE_MS);
  assert.equal(b.phase, 'attract');
});

test('Results resets to Attract 12 s after it appears, and ignores the first input burst', () => {
  const { b, store } = booth();
  b.press('start', 0);
  playPerfectly(b, 0);
  b.tick(RUN_MS);
  assert.equal(b.phase, 'results');
  b.press('L', RUN_MS + 50);
  b.press('L', RUN_MS + RESULTS_INPUT_GUARD_MS - 1);
  assert.equal(b.phase, 'results');
  b.tick(RUN_MS + IDLE_MS - 1);
  assert.equal(b.phase, 'results');
  const events = b.tick(RUN_MS + IDLE_MS);
  assert.equal(b.phase, 'attract');
  assert.ok(events.some((e) => e.type === 'phase' && e.reason === 'results-timeout'));
  assert.equal(store.writes, 1);
});

test('one input on Results replays from a clean slate', () => {
  const { b } = booth();
  b.press('start', 0);
  playPerfectly(b, 0);
  b.tick(RUN_MS);
  const before = b.session;
  b.press('R', RUN_MS + 2_000);
  assert.equal(b.phase, 'playing');
  assert.equal(b.session, before + 1);
  assert.equal(b.run!.score, 0);
  assert.equal(b.run!.streak, 0);
  assert.equal(b.run!.spare, 'locked');
  assert.equal(b.results, null);
});

test('rapid taps across the Results reset start exactly one clean run', () => {
  const { b, store } = booth();
  b.press('start', 0);
  playPerfectly(b, 0);
  b.tick(RUN_MS);
  const resetAt = RUN_MS + IDLE_MS;
  let starts = 0;
  for (let t = resetAt - 100; t <= resetAt + 400; t += 25) {
    const events = b.press('L', t);
    starts += events.filter((e) => e.type === 'phase' && e.to === 'playing').length;
  }
  assert.equal(starts, 1);
  assert.equal(b.phase, 'playing');
  assert.ok(b.run!.outcomes.every((o) => o === null));
  assert.equal(store.writes, 1);
});

test('hiding the tab mid-run abandons it to a fresh Attract without a score', () => {
  const { b, store } = booth();
  b.press('start', 0);
  b.press('R', 2_500);
  b.hide(3_000);
  assert.equal(b.phase, 'attract');
  assert.equal(b.run, null);
  assert.equal(b.demoTime(3_000), 0);
  tickUntil(b, 3_000, 3_000 + RUN_MS + IDLE_MS, 100);
  assert.equal(store.writes, 0);
});

test('hiding the tab on Results also returns to a fresh Attract', () => {
  const { b } = booth();
  b.press('start', 0);
  playPerfectly(b, 0);
  b.tick(RUN_MS);
  b.hide(RUN_MS + 1_000);
  assert.equal(b.phase, 'attract');
  assert.equal(b.results, null);
});
