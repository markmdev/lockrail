import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { mulberry32 } from '../src/core/rng.ts';

const MASTER = 0x5eed_2026;
const rng = mulberry32(MASTER);
const seen = new Set<number>();
const draw = (n: number) => {
  const out: number[] = [];
  while (out.length < n) {
    const s = Math.floor(rng() * 4294967296) >>> 0;
    if (seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
};
const tuning = draw(200);
const holdout = draw(1_000);
const sha = (xs: number[]) => createHash('sha256').update(xs.join(',')).digest('hex');
const manifest = {
  note: 'Locked director seed manifest. Tuning seeds may be used while authoring; holdout seeds only for the paired comparison.',
  master: `0x${MASTER.toString(16)}`,
  tuning: { count: tuning.length, sha256: sha(tuning), seeds: tuning },
  holdout: { count: holdout.length, sha256: sha(holdout), seeds: holdout },
};
writeFileSync(new URL('../eval/seed-manifest.json', import.meta.url), JSON.stringify(manifest, null, 1) + '\n');
console.log(`tuning ${manifest.tuning.sha256}\nholdout ${manifest.holdout.sha256}`);
