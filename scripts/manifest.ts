import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const MANIFEST_SHA256 = {
  tuning: 'f20754f287e1e566f1b6f983b8e7ab2ac6abec2449ecef28ded7180bc01179e4',
  holdout: '59efe7adac1212df85020e11c0cfa813bab3d8ec4cd90d3b36819edf38ff298f',
} as const;

export type SeedSet = keyof typeof MANIFEST_SHA256;

export function seedDigest(seeds: readonly number[]): string {
  return createHash('sha256').update(seeds.join(',')).digest('hex');
}

export function loadSeeds(set: SeedSet): number[] {
  const manifest = JSON.parse(readFileSync(new URL('../eval/seed-manifest.json', import.meta.url), 'utf8'));
  const seeds: number[] = manifest[set].seeds;
  const sha = seedDigest(seeds);
  if (sha !== MANIFEST_SHA256[set]) throw new Error(`${set} seed manifest changed: ${sha}`);
  return seeds;
}
