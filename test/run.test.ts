import assert from 'node:assert/strict';
import { test } from 'node:test';
import { POINTS_SPARE, stopPoints } from '../src/core/rules.ts';
import { Run } from '../src/core/run.ts';
import type { Beat, Call, RunEvent, Schedule } from '../src/core/types.ts';
import { buildBeat } from '../src/director/director-a.ts';

function schedule(beats: Beat[]): Schedule {
  return { director: 'test', seed: 0, beats };
}

function lineup(...templates: [Beat['template'], 'L' | 'R'][]): Schedule {
  const beats: Beat[] = [];
  let start = 700;
  templates.forEach(([tpl, side], i) => {
    const b = buildBeat(i, tpl, side, start);
    beats.push(b);
    start = b.commit.gate + 1_000;
  });
  return schedule(beats);
}

const outcomeOf = (events: RunEvent[]) => events.findLast((e) => e.type === 'outcome');
const kindAt = (run: Run, call: Call, t: number) => {
  const e = outcomeOf(run.call(call, t));
  return e && e.type === 'outcome' ? e.outcome.kind : null;
};

test('waiting for the lock and slamming the commit side stops it and grows the streak', () => {
  const s = lineup(['clean', 'R'], ['clean', 'L']);
  const run = new Run(s);
  const [a, b] = s.beats;
  assert.equal(kindAt(run, 'R', a!.commit.lock + 300), 'stopped');
  assert.equal(run.streak, 1);
  assert.equal(kindAt(run, 'L', b!.commit.lock), 'stopped');
  assert.equal(run.streak, 2);
  assert.equal(run.score, stopPoints(1) + stopPoints(2));
});

test('the streak bonus is capped', () => {
  assert.equal(stopPoints(5), stopPoints(9));
  assert.ok(stopPoints(5) > stopPoints(4));
});

test('calling the fake side before the lock bites on the fake and spends the beat', () => {
  const s = lineup(['feint-cross', 'R']);
  const b = s.beats[0]!;
  const run = new Run(s);
  assert.equal(kindAt(run, 'L', b.decoy!.hollow + 50), 'bit-fake');
  const again = run.call('R', b.commit.lock + 100);
  assert.deepEqual(again.at(-1), { type: 'ignored', at: b.commit.lock + 100, call: 'R', reason: 'already-called' });
  assert.equal(run.advance(b.commit.gate + 1).filter((e) => e.type === 'outcome').length, 0);
  assert.equal(run.score, 0);
});

test('calling the real side before the lock is too early, not a stop', () => {
  const s = lineup(['clean', 'L'], ['feint-cross', 'R']);
  const run = new Run(s);
  assert.equal(kindAt(run, 'L', s.beats[0]!.commit.appear + 100), 'too-early');
  assert.equal(kindAt(run, 'R', s.beats[1]!.commit.lock - 1), 'too-early');
});

test('a same-side fake bites only while the hollow ring is alive', () => {
  const s = lineup(['feint-same', 'L'], ['feint-same', 'R']);
  const run = new Run(s);
  assert.equal(kindAt(run, 'L', s.beats[0]!.decoy!.hollow + 10), 'bit-fake');
  assert.equal(kindAt(run, 'R', s.beats[1]!.decoy!.burst + 10), 'too-early');
});

test('the wrong gate after the lock is a miss; no call at all is a breach at the gate', () => {
  const s = lineup(['split', 'L'], ['late-bait', 'R']);
  const run = new Run(s);
  assert.equal(kindAt(run, 'R', s.beats[0]!.commit.lock + 50), 'wrong-gate');
  const breach = run.advance(s.beats[1]!.commit.gate).find((e) => e.type === 'outcome');
  assert.ok(breach && breach.type === 'outcome' && breach.outcome.kind === 'breached');
  assert.equal(breach.at, s.beats[1]!.commit.gate);
});

test('a call after the gate or between beats is ignored', () => {
  const s = lineup(['clean', 'L'], ['clean', 'R']);
  const run = new Run(s);
  const between = run.call('L', s.beats[0]!.commit.gate + 300);
  assert.deepEqual(between.at(-1), { type: 'ignored', at: s.beats[0]!.commit.gate + 300, call: 'L', reason: 'no-beat' });
});

test('one beat never has two deadlines: one commit, at most one decoy', () => {
  for (const tpl of ['clean', 'feint-cross', 'feint-same', 'late-bait', 'split'] as const) {
    const b = buildBeat(5, tpl, 'L', 1_000);
    assert.ok(b.decoy === null || b.decoy.burst < b.commit.lock);
  }
});

test('BOTH is locked through the opening beats', () => {
  const s = lineup(['clean', 'L'], ['clean', 'R'], ['clean', 'L'], ['clean', 'R']);
  const run = new Run(s);
  const e = run.call('B', s.beats[0]!.commit.lock + 50);
  assert.deepEqual(e.at(-1), { type: 'ignored', at: s.beats[0]!.commit.lock + 50, call: 'B', reason: 'spare-unavailable' });
  assert.equal(run.spare, 'locked');
  run.advance(s.beats[3]!.start);
  assert.equal(run.spare, 'ready');
});

test('BOTH after the lock saves the beat for fewer points, breaks the streak, and is spent', () => {
  const s = lineup(['clean', 'L'], ['clean', 'R'], ['clean', 'L'], ['feint-cross', 'R'], ['clean', 'L']);
  const run = new Run(s);
  kindAt(run, 'L', s.beats[2]!.commit.lock + 10);
  assert.equal(run.streak, 1);
  const before = run.score;
  assert.equal(kindAt(run, 'B', s.beats[3]!.commit.lock + 10), 'spare-save');
  assert.equal(run.score - before, POINTS_SPARE);
  assert.ok(POINTS_SPARE < stopPoints(1));
  assert.equal(run.streak, 0);
  assert.equal(run.spare, 'used');
  const e = run.call('B', s.beats[4]!.commit.lock + 10);
  assert.equal(e.at(-1)!.type, 'ignored');
});

test('BOTH before the lock fails like any early guess and burns the spare', () => {
  const s = lineup(['clean', 'L'], ['clean', 'R'], ['clean', 'L'], ['feint-cross', 'R']);
  const run = new Run(s);
  assert.equal(kindAt(run, 'B', s.beats[3]!.decoy!.hollow + 10), 'bit-fake');
  assert.equal(run.spare, 'used');
});

test('BOTH cannot rescue an early guess', () => {
  const s = lineup(['clean', 'L'], ['clean', 'R'], ['clean', 'L'], ['feint-cross', 'R']);
  const run = new Run(s);
  kindAt(run, 'L', s.beats[3]!.decoy!.hollow + 10);
  const e = run.call('B', s.beats[3]!.commit.lock + 10);
  assert.equal(e.at(-1)!.type, 'ignored');
  assert.equal(run.spare, 'ready');
});
