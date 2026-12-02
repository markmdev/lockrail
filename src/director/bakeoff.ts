import type { DirectorReport, PolicySummary } from './report.ts';

export const NOVICE_POLICY = 'cue-reader';
export const GUESSER_POLICY = 'first-move-guesser';
export const MIN_NOVICE_P10_GAIN = 0.1;
export const MAX_GUESSER_MEAN_LIFT = 0.03;

export interface BakeoffInput {
  safety: Pick<DirectorReport['safety'], 'pass'>;
  policies: Pick<PolicySummary, 'policy' | 'correctRate'>[];
}

export type Winner = 'A' | 'B' | 'none';

export interface Verdict {
  winner: Winner;
  safeA: boolean;
  safeB: boolean;
  noviceP10: { A: number; B: number; gain: number };
  guesserMean: { A: number; B: number; lift: number };
  reason: string;
}

const correct = (r: BakeoffInput, policy: string) => r.policies.find((p) => p.policy === policy)!.correctRate;
const pp = (x: number) => `${(x * 100).toFixed(1)} pp`;

export function decide(a: BakeoffInput, b: BakeoffInput): Verdict {
  const noviceP10 = { A: correct(a, NOVICE_POLICY).p10, B: correct(b, NOVICE_POLICY).p10, gain: 0 };
  noviceP10.gain = Math.round((noviceP10.B - noviceP10.A) * 1e4) / 1e4;
  const guesserMean = { A: correct(a, GUESSER_POLICY).mean, B: correct(b, GUESSER_POLICY).mean, lift: 0 };
  guesserMean.lift = Math.round((guesserMean.B - guesserMean.A) * 1e4) / 1e4;
  const safeA = a.safety.pass;
  const safeB = b.safety.pass;
  const base = { safeA, safeB, noviceP10, guesserMean };
  if (!safeA && !safeB) return { ...base, winner: 'none', reason: 'Neither director passes the safety gate. Reject both.' };
  if (!safeB) return { ...base, winner: 'A', reason: 'Only A passes the safety gate.' };
  if (!safeA) return { ...base, winner: 'B', reason: 'Only B passes the safety gate. No playability uplift is claimed.' };
  const gainOk = noviceP10.gain >= MIN_NOVICE_P10_GAIN - 1e-9;
  const liftOk = guesserMean.lift <= MAX_GUESSER_MEAN_LIFT + 1e-9;
  if (gainOk && liftOk) {
    return { ...base, winner: 'B', reason: `Both safe. B lifts novice p10 by ${pp(noviceP10.gain)} (needs ≥ 10 pp) and the guesser mean by ${pp(guesserMean.lift)} (cap 3 pp).` };
  }
  const why = [
    gainOk ? null : `novice p10 gain is ${pp(noviceP10.gain)}, short of the 10 pp bar`,
    liftOk ? null : `guesser mean rises ${pp(guesserMean.lift)}, over the 3 pp cap`,
  ].filter(Boolean);
  return { ...base, winner: 'A', reason: `Both safe, but ${why.join(' and ')}. Ship A.` };
}
