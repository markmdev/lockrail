import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RUN_MS, WINDOW_FLOOR_MS } from '../src/core/rules.ts';
import type { Schedule } from '../src/core/types.ts';
import { directorA } from '../src/director/director-a.ts';
import { checkSchedule } from '../src/director/evaluate.ts';
import { loadSeeds } from '../scripts/manifest.ts';

const holdout = loadSeeds('holdout');
const codes = (s: Schedule) => checkSchedule(s).map((v) => v.code);
const clone = (s: Schedule): Schedule => structuredClone(s);

test('Director A passes every safety rule on all 1,000 holdout seeds', () => {
  for (const seed of holdout) {
    const s = directorA.schedule(seed);
    assert.deepEqual(checkSchedule(s), [], `seed ${seed}`);
    assert.ok(s.beats.length >= 12);
    assert.ok(s.beats.at(-1)!.commit.gate <= RUN_MS);
    assert.equal(s.beats[0]!.decoy, null);
    assert.ok(s.beats[0]!.commit.lock <= 4_000);
    assert.ok(s.beats[1]!.decoy);
    for (const b of s.beats.slice(0, 3)) assert.ok(b.commit.gate - b.commit.lock >= 1_400);
    for (const b of s.beats) assert.ok(b.commit.gate - b.commit.lock >= WINDOW_FLOOR_MS);
  }
});

test('Director A is a pure function of the seed', () => {
  for (const seed of holdout.slice(0, 200)) assert.deepEqual(directorA.schedule(seed), directorA.schedule(seed));
  assert.notDeepEqual(directorA.schedule(holdout[0]!), directorA.schedule(holdout[1]!));
});

test('fakes land on the same side and the opposite side, so always-switch fails', () => {
  let same = 0;
  let cross = 0;
  for (const seed of holdout.slice(0, 100)) {
    for (const b of directorA.schedule(seed).beats) {
      if (!b.decoy) continue;
      if (b.decoy.side === b.commit.side) same++;
      else cross++;
    }
  }
  assert.ok(same > 100 && cross > 100);
});

test('negative control: an overlapping beat fails the evaluator', () => {
  const s = clone(directorA.schedule(holdout[0]!));
  const b = s.beats[5]!;
  const shift = b.start - (s.beats[4]!.commit.gate - 200);
  b.start -= shift;
  b.commit.appear -= shift;
  b.commit.lock -= shift;
  b.commit.gate -= shift;
  if (b.decoy) {
    b.decoy.appear -= shift;
    b.decoy.hollow -= shift;
    b.decoy.burst -= shift;
  }
  assert.ok(codes(s).includes('overlap'));
});

test('negative control: a shortened window fails the evaluator', () => {
  const s = clone(directorA.schedule(holdout[0]!));
  s.beats[9]!.commit.gate = s.beats[9]!.commit.lock + 640;
  assert.deepEqual(codes(s), ['window-below-floor']);
  const opening = clone(directorA.schedule(holdout[0]!));
  opening.beats[2]!.commit.gate = opening.beats[2]!.commit.lock + 1_200;
  assert.deepEqual(codes(opening), ['opening-window']);
});

test('negative control: out-of-run beats, live decoys at lock, early spares and late first stops fail', () => {
  const late = clone(directorA.schedule(holdout[0]!));
  late.beats.at(-1)!.commit.gate = RUN_MS + 100;
  assert.ok(codes(late).includes('out-of-run'));

  const live = clone(directorA.schedule(holdout[0]!));
  const withDecoy = live.beats.find((b) => b.decoy)!;
  withDecoy.decoy!.burst = withDecoy.commit.lock;
  assert.ok(codes(live).includes('decoy-alive-at-lock'));

  const spare = clone(directorA.schedule(holdout[0]!));
  spare.beats[1]!.spare = true;
  assert.ok(codes(spare).includes('spare-too-early'));

  const slow = clone(directorA.schedule(holdout[0]!));
  slow.beats[0]!.commit.lock = 4_500;
  slow.beats[0]!.commit.gate = 6_000;
  assert.ok(codes(slow).includes('first-stop-late'));
});
