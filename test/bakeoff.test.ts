import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { test } from 'node:test';
import { decide, type BakeoffInput } from '../src/director/bakeoff.ts';
import { directorB, MAX_SAME_SIDE_RUN, MAX_SAME_TEMPLATE_RUN } from '../src/director/director-b.ts';
import { evaluateDirector } from '../src/director/report.ts';
import { SHIPPED_DIRECTOR } from '../src/director/shipped.ts';
import { loadSeeds } from '../scripts/manifest.ts';

function report(pass: boolean, noviceP10: number, guesserMean: number): BakeoffInput {
  const rate = (mean: number, p10: number) => ({ mean, p10, p50: 0, p90: 0, min: 0 });
  return {
    safety: { pass },
    policies: [
      { policy: 'cue-reader', correctRate: rate(0.95, noviceP10) },
      { policy: 'first-move-guesser', correctRate: rate(guesserMean, 0.4) },
    ],
  };
}

test('selection rule: B ships only with a 10 pp novice p10 gain and at most 3 pp guesser lift', () => {
  const a = report(true, 0.8, 0.5);
  assert.equal(decide(a, report(true, 0.9, 0.53)).winner, 'B');
  assert.equal(decide(a, report(true, 0.899, 0.5)).winner, 'A');
  assert.equal(decide(a, report(true, 0.95, 0.531)).winner, 'A');
  assert.equal(decide(a, report(true, 0.7, 0.5)).winner, 'A');
});

test('selection rule: safety decides before playability, and two unsafe directors are both rejected', () => {
  assert.equal(decide(report(true, 0.8, 0.5), report(false, 1, 0.5)).winner, 'A');
  const onlyB = decide(report(false, 0.8, 0.5), report(true, 0.8, 0.5));
  assert.equal(onlyB.winner, 'B');
  assert.match(onlyB.reason, /No playability uplift/);
  assert.equal(decide(report(false, 0.8, 0.5), report(false, 1, 0.5)).winner, 'none');
});

test('Director B passes every safety rule and replays identically on all 1,000 holdout seeds', () => {
  const r = evaluateDirector(directorB, loadSeeds('holdout'));
  assert.deepEqual(r.safety.violations, {});
  assert.equal(r.safety.pass, true);
  assert.ok(r.shape.minWindowMs >= 700);
});

test('Director B never repeats a side or a pattern more than its cap', () => {
  for (const seed of loadSeeds('holdout')) {
    const beats = directorB.schedule(seed).beats;
    for (let i = MAX_SAME_SIDE_RUN; i < beats.length; i++) {
      const run = beats.slice(i - MAX_SAME_SIDE_RUN, i + 1);
      assert.ok(!run.every((b) => b.commit.side === run[0]!.commit.side), `seed ${seed} side run at ${i}`);
    }
    for (let i = MAX_SAME_TEMPLATE_RUN; i < beats.length; i++) {
      const run = beats.slice(i - MAX_SAME_TEMPLATE_RUN, i + 1);
      assert.ok(!run.every((b) => b.template === run[0]!.template), `seed ${seed} template run at ${i}`);
    }
  }
});

test('the shipped director is the recorded bakeoff winner', () => {
  const bakeoff = JSON.parse(readFileSync(new URL('../eval/director-bakeoff.json', import.meta.url), 'utf8'));
  assert.equal(bakeoff.seeds, 1_000);
  assert.equal(bakeoff.verdict.winner, SHIPPED_DIRECTOR.id);
  assert.ok(bakeoff.negativeControls.length >= 3 && bakeoff.negativeControls.every((c: { safetyPass: boolean }) => !c.safetyPass));
});

test('no working-title leftovers or local machine paths in shipped or public files', () => {
  const root = new URL('../', import.meta.url);
  const skip = new Set(['node_modules', '.proof', '.verify-tmp', 'eval']);
  const files: string[] = [];
  const walk = (rel: string) => {
    for (const f of readdirSync(new URL(rel, root))) {
      if (skip.has(f) || f.startsWith('.DS_')) continue;
      const path = rel + f;
      if (statSync(new URL(path, root)).isDirectory()) walk(path + '/');
      else files.push(path);
    }
  };
  walk('');
  const banned = new RegExp(['call' + 'shot', '/Us' + 'ers/'].join('|'), 'i');
  for (const f of files) assert.doesNotMatch(readFileSync(new URL(f, root), 'utf8'), banned, f);
});
