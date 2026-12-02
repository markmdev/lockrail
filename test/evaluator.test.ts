import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { RUN_MS } from '../src/core/rules.ts';
import { directorA } from '../src/director/director-a.ts';
import { POLICIES } from '../src/director/policies.ts';
import { evaluateDirector } from '../src/director/report.ts';
import { simulate } from '../src/director/simulate.ts';
import { loadSeeds } from '../scripts/manifest.ts';

test('the seed manifest is locked: 1,000 holdout and 200 tuning seeds, disjoint', () => {
  const holdout = loadSeeds('holdout');
  const tuning = loadSeeds('tuning');
  assert.equal(holdout.length, 1_000);
  assert.equal(tuning.length, 200);
  assert.equal(new Set([...holdout, ...tuning]).size, 1_200);
});

test('all 1,000 holdout seeds replay identically under two different frame cadences', () => {
  const report = evaluateDirector(directorA, loadSeeds('holdout'));
  assert.equal(report.safety.nondeterministicSchedules, 0);
  assert.equal(report.safety.nondeterministicReplays, 0);
  assert.equal(report.safety.runsEndingOffTarget, 0);
  assert.deepEqual(report.safety.violations, {});
  assert.equal(report.safety.pass, true);
});

test('bots play the real 60 s booth machine and only Results writes a score', () => {
  const seed = loadSeeds('tuning')[0]!;
  for (const p of POLICIES) {
    const r = simulate(directorA, seed, p, 1000 / 60);
    assert.equal(r.resultsAfterStartMs, RUN_MS);
    assert.ok(r.storeWrites <= 1);
    assert.deepEqual(r.phases.map((x) => x.to), ['playing', 'results']);
  }
});

test('reading the cue beats guessing from the first movement', () => {
  const report = evaluateDirector(directorA, loadSeeds('tuning'));
  const by = Object.fromEntries(report.policies.map((p) => [p.policy, p.correctRate.mean]));
  assert.ok(by['cue-reader']! > by['first-move-guesser']! + 0.3);
  assert.ok(by['first-move-guesser']! < 0.6);
  assert.ok(by['onset-guesser']! < 0.05);
});

test('the game core and director never touch the DOM, canvas or audio', () => {
  const banned = /(?<![\w-])(window|document|HTMLCanvasElement|CanvasRenderingContext2D|AudioContext|localStorage|requestAnimationFrame|performance)(?![\w-])/;
  for (const dir of ['core', 'director']) {
    const root = new URL(`../src/${dir}/`, import.meta.url);
    for (const f of readdirSync(root)) assert.doesNotMatch(readFileSync(new URL(f, root), 'utf8'), banned, `${dir}/${f}`);
  }
});
