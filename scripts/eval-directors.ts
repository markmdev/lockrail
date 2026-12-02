import { mkdirSync, writeFileSync } from 'node:fs';
import { loadSeeds, MANIFEST_SHA256, type SeedSet } from './manifest.ts';
import { directorA } from '../src/director/director-a.ts';
import { directorB } from '../src/director/director-b.ts';
import { decide, GUESSER_POLICY, NOVICE_POLICY, type Verdict } from '../src/director/bakeoff.ts';
import { ALT_TICK_MS, FAST_TICK_MS, evaluateDirector, type DirectorReport } from '../src/director/report.ts';
import { NOVICE_RT } from '../src/director/policies.ts';
import { SHIPPED_DIRECTOR } from '../src/director/shipped.ts';
import type { Director, Schedule } from '../src/core/types.ts';

function sabotaged(id: string, base: Director, harm: (s: Schedule) => void): Director {
  return {
    id,
    schedule(seed) {
      const s = structuredClone(base.schedule(seed));
      harm(s);
      return s;
    },
  };
}

const CONTROLS: { name: string; director: Director }[] = [
  {
    name: 'B with beat 9 window cut to 640 ms',
    director: sabotaged('B-short-window', directorB, (s) => {
      s.beats[9]!.commit.gate = s.beats[9]!.commit.lock + 640;
    }),
  },
  {
    name: 'B with beat 5 pulled to start 200 ms before beat 4 gate',
    director: sabotaged('B-overlap', directorB, (s) => {
      const b = s.beats[5]!;
      const by = b.start - (s.beats[4]!.commit.gate - 200);
      b.start -= by;
      b.commit = { ...b.commit, appear: b.commit.appear - by, lock: b.commit.lock - by, gate: b.commit.gate - by };
      if (b.decoy) b.decoy = { ...b.decoy, appear: b.decoy.appear - by, hollow: b.decoy.hollow - by, burst: b.decoy.burst - by };
    }),
  },
  {
    name: 'A with its final beat pushed past 60 s',
    director: sabotaged('A-out-of-run', directorA, (s) => {
      s.beats.at(-1)!.commit.gate = 60_100;
    }),
  },
];

const NAMES: Record<string, string> = {
  'onset-guesser': 'impatient',
  'first-move-guesser': 'first-movement',
  'cue-reader': 'novice',
  'near-perfect': 'near-perfect',
};

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const pp = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)} pp`;

function summary(r: DirectorReport) {
  const { perSeed: _rows, ...rest } = r;
  return rest;
}

function directorTable(r: DirectorReport, set: SeedSet): string {
  return [
    `### Director ${r.director} · ${r.seeds} ${set} seeds`,
    '',
    `Safety **${r.safety.pass ? 'PASS' : 'FAIL'}** · violations ${JSON.stringify(r.safety.violations)} · nondeterministic schedules ${r.safety.nondeterministicSchedules} · nondeterministic replays ${r.safety.nondeterministicReplays} · runs not ending at 60.000 s ${r.safety.runsEndingOffTarget}`,
    '',
    `Beats ${r.shape.beats.min}–${r.shape.beats.max} (mean ${r.shape.beats.mean}) · min window ${r.shape.minWindowMs} ms · opening min ${r.shape.openingMinWindowMs} ms · latest final gate ${r.shape.lastGateMs.max} ms · first mover is real ${pct(r.shape.firstMovementIsCommit)}`,
    '',
    '| Policy | Mean correct | p10 | p50 | p90 | Mean score | Bit fake | Too early | Wrong gate | Breached |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...r.policies.map((p) =>
      `| ${NAMES[p.policy]} | ${pct(p.correctRate.mean)} | ${pct(p.correctRate.p10)} | ${pct(p.correctRate.p50)} | ${pct(p.correctRate.p90)} | ${p.score.mean} | ${pct(p.outcomeShare['bit-fake'])} | ${pct(p.outcomeShare['too-early'])} | ${pct(p.outcomeShare['wrong-gate'])} | ${pct(p.outcomeShare.breached)} |`,
    ),
    '',
  ].join('\n');
}

function paired(a: DirectorReport, b: DirectorReport) {
  const rows = a.perSeed.map((ra, i) => {
    const rb = b.perSeed[i]!;
    if (rb.seed !== ra.seed) throw new Error('seed order differs between directors');
    return {
      seed: ra.seed,
      beats: [ra.beats, rb.beats],
      novice: [ra.correct[NOVICE_POLICY]!, rb.correct[NOVICE_POLICY]!],
      firstMovement: [ra.correct[GUESSER_POLICY]!, rb.correct[GUESSER_POLICY]!],
    };
  });
  const diffs = rows.map((r) => r.novice[1]! - r.novice[0]!);
  const mean = diffs.reduce((x, y) => x + y, 0) / diffs.length;
  return {
    noviceMeanPairedDiff: Math.round(mean * 1e4) / 1e4,
    seedsBBetter: diffs.filter((d) => d > 1e-9).length,
    seedsTied: diffs.filter((d) => Math.abs(d) <= 1e-9).length,
    seedsABetter: diffs.filter((d) => d < -1e-9).length,
    rows,
  };
}

function comparison(a: DirectorReport, b: DirectorReport, v: Verdict, set: SeedSet): string {
  const row = (label: string, pa: number, pb: number) => `| ${label} | ${pct(pa)} | ${pct(pb)} | ${pp(pb - pa)} |`;
  const by = (r: DirectorReport, id: string) => r.policies.find((p) => p.policy === id)!.correctRate;
  return [
    `# Director A vs Director B · ${a.seeds} paired ${set} seeds`,
    '',
    '| Metric | A | B | B − A |',
    '| --- | ---: | ---: | ---: |',
    `| Safety gate | ${a.safety.pass ? 'PASS' : 'FAIL'} | ${b.safety.pass ? 'PASS' : 'FAIL'} | |`,
    `| Beats per run (mean) | ${a.shape.beats.mean} | ${b.shape.beats.mean} | ${(b.shape.beats.mean - a.shape.beats.mean).toFixed(2)} |`,
    row('**Novice p10 correct** (rule: ≥ +10 pp)', v.noviceP10.A, v.noviceP10.B),
    row('Novice mean correct', by(a, NOVICE_POLICY).mean, by(b, NOVICE_POLICY).mean),
    row('**First-movement mean correct** (rule: ≤ +3 pp)', v.guesserMean.A, v.guesserMean.B),
    row('Impatient mean correct', by(a, 'onset-guesser').mean, by(b, 'onset-guesser').mean),
    row('Near-perfect mean correct', by(a, 'near-perfect').mean, by(b, 'near-perfect').mean),
    '',
    `**Winner: ${v.winner}.** ${v.reason}`,
    '',
    directorTable(a, set),
    directorTable(b, set),
  ].join('\n');
}

const set: SeedSet = process.argv.includes('--tuning') ? 'tuning' : 'holdout';
const seeds = loadSeeds(set);
const out = new URL('../eval/out/', import.meta.url);
mkdirSync(out, { recursive: true });
const started = performance.now();
const a = evaluateDirector(directorA, seeds);
const b = evaluateDirector(directorB, seeds);
const verdict = decide(a, b);
for (const r of [a, b]) writeFileSync(new URL(`director-${r.director}-${set}.json`, out), JSON.stringify(summary(r), null, 2) + '\n');
const md = comparison(a, b, verdict, set);
writeFileSync(new URL(`bakeoff-${set}.md`, out), md);
console.log(md);
console.log(`evaluated ${seeds.length} seeds × 2 directors × 4 policies × 2 frame cadences in ${((performance.now() - started) / 1000).toFixed(1)} s`);

if (set === 'holdout') {
  const controls = CONTROLS.map(({ name, director }) => {
    const r = evaluateDirector(director, seeds);
    console.log(`negative control · ${name}: safety ${r.safety.pass ? 'PASS (harness broken!)' : 'FAIL as expected'} · ${JSON.stringify(r.safety.violations)}`);
    return { name, director: director.id, safetyPass: r.safety.pass, violations: r.safety.violations, schedulesWithViolations: r.safety.schedulesWithViolations };
  });
  if (controls.some((c) => c.safetyPass)) process.exit(1);
  const bakeoff = {
    seedSet: set,
    manifestSha256: MANIFEST_SHA256[set],
    seeds: seeds.length,
    replayTicksMs: [Math.round(FAST_TICK_MS * 1000) / 1000, ALT_TICK_MS],
    noviceReaction: NOVICE_RT,
    policies: NAMES,
    rule: 'Both must pass safety. Ship B only if novice p10 correct gains >= 10 pp over A and first-movement mean correct rises <= 3 pp; if only one passes safety ship it; else reject both.',
    verdict,
    shipped: SHIPPED_DIRECTOR.id,
    negativeControls: controls,
    A: summary(a),
    B: summary(b),
    paired: paired(a, b),
  };
  writeFileSync(new URL('../eval/director-bakeoff.json', import.meta.url), JSON.stringify(bakeoff) + '\n');
  if (verdict.winner !== SHIPPED_DIRECTOR.id) {
    console.error(`shipped director ${SHIPPED_DIRECTOR.id} does not match the bakeoff winner ${verdict.winner}`);
    process.exit(1);
  }
}
process.exit(a.safety.pass || b.safety.pass ? 0 : 1);
