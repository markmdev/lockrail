import { fnv1a, mulberry32, type Rng } from '../core/rng.ts';
import { firstMovement, type Call, type Schedule } from '../core/types.ts';

export interface PlannedPress {
  at: number;
  call: Call;
}

export interface Policy {
  id: string;
  label: string;
  plan(schedule: Schedule, rng: Rng): PlannedPress[];
}

export const NOVICE_RT = { medianMs: 520, sigma: 0.3, minMs: 230, maxMs: 1_600 } as const;

export function noviceReaction(rng: Rng): number {
  const u = Math.max(rng(), 1e-9);
  const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
  const ms = NOVICE_RT.medianMs * Math.exp(NOVICE_RT.sigma * z);
  return Math.round(Math.min(NOVICE_RT.maxMs, Math.max(NOVICE_RT.minMs, ms)));
}

export const firstMoveGuesser: Policy = {
  id: 'first-move-guesser',
  label: 'First-movement guesser: hears the lock tick, slams the side that moved first',
  plan(schedule, rng) {
    return schedule.beats.map((b) => {
      const rt = noviceReaction(rng);
      const first = firstMovement(b);
      const side = first.tie ? (rng() < 0.5 ? 'L' : 'R') : first.side;
      return { at: b.commit.lock + rt, call: side };
    });
  },
};

export const onsetGuesser: Policy = {
  id: 'onset-guesser',
  label: 'Impatient guesser: slams the side that moved first as soon as it moves',
  plan(schedule, rng) {
    return schedule.beats.map((b) => {
      const rt = noviceReaction(rng);
      const first = firstMovement(b);
      const side = first.tie ? (rng() < 0.5 ? 'L' : 'R') : first.side;
      return { at: first.at + rt, call: side };
    });
  },
};

export const cueReader: Policy = {
  id: 'cue-reader',
  label: `Novice cue reader: waits for the lock, lognormal reaction (median ${NOVICE_RT.medianMs} ms, sigma ${NOVICE_RT.sigma})`,
  plan(schedule, rng) {
    return schedule.beats.map((b) => ({ at: b.commit.lock + noviceReaction(rng), call: b.commit.side }));
  },
};

export const nearPerfect: Policy = {
  id: 'near-perfect',
  label: 'Near-perfect cue reader: waits for the lock, 170–230 ms reaction',
  plan(schedule, rng) {
    return schedule.beats.map((b) => ({ at: b.commit.lock + 170 + Math.round(rng() * 60), call: b.commit.side }));
  },
};

export const POLICIES: readonly Policy[] = [firstMoveGuesser, onsetGuesser, cueReader, nearPerfect];

export function policyRng(seed: number, policy: Policy): Rng {
  return mulberry32((seed ^ parseInt(fnv1a(policy.id), 16)) >>> 0);
}
