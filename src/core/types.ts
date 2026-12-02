export type Side = 'L' | 'R';
export type Call = Side | 'B';
export type Press = Call | 'start';

export type TemplateId = 'clean' | 'feint-cross' | 'feint-same' | 'late-bait' | 'split';

export interface Commit {
  side: Side;
  appear: number;
  lock: number;
  gate: number;
}

export interface Decoy {
  side: Side;
  appear: number;
  hollow: number;
  burst: number;
}

export interface Beat {
  index: number;
  template: TemplateId;
  start: number;
  commit: Commit;
  decoy: Decoy | null;
  spare: boolean;
}

export interface Schedule {
  director: string;
  seed: number;
  beats: Beat[];
}

export interface Director {
  id: string;
  schedule(seed: number): Schedule;
}

export type OutcomeKind = 'stopped' | 'spare-save' | 'bit-fake' | 'too-early' | 'wrong-gate' | 'breached';

export interface Outcome {
  beat: number;
  kind: OutcomeKind;
  at: number;
  call: Call | null;
  points: number;
  streak: number;
}

export type SpareState = 'locked' | 'ready' | 'used';

export type RunEvent =
  | { type: 'appear'; at: number; beat: number; role: 'commit' | 'decoy'; side: Side }
  | { type: 'hollow'; at: number; beat: number; side: Side }
  | { type: 'burst'; at: number; beat: number; side: Side }
  | { type: 'lock'; at: number; beat: number; side: Side }
  | { type: 'spare-open'; at: number }
  | { type: 'outcome'; at: number; outcome: Outcome; gates: Side[] }
  | { type: 'ignored'; at: number; call: Call; reason: 'no-beat' | 'already-called' | 'spare-unavailable' }
  | { type: 'end'; at: number; score: number };

export function other(side: Side): Side {
  return side === 'L' ? 'R' : 'L';
}

export function beatEnd(beat: Beat): number {
  return beat.commit.gate;
}

export function firstMovement(beat: Beat): { side: Side; at: number; tie: boolean } {
  const d = beat.decoy;
  if (!d || beat.commit.appear < d.appear) return { side: beat.commit.side, at: beat.commit.appear, tie: false };
  if (d.appear < beat.commit.appear) return { side: d.side, at: d.appear, tie: false };
  return { side: beat.commit.side, at: d.appear, tie: true };
}
