import type { Call, Schedule } from './types.ts';

export const ATTRACT_LOOP_MS = 15_500;

export const ATTRACT_SCHEDULE: Schedule = {
  director: 'attract',
  seed: 0,
  beats: [
    {
      index: 0,
      template: 'feint-cross',
      start: 300,
      decoy: { side: 'L', appear: 300, hollow: 700, burst: 1_500 },
      commit: { side: 'R', appear: 900, lock: 2_100, gate: 3_500 },
      spare: false,
    },
    {
      index: 1,
      template: 'late-bait',
      start: 4_300,
      commit: { side: 'L', appear: 4_300, lock: 5_900, gate: 7_200 },
      decoy: { side: 'R', appear: 4_550, hollow: 4_950, burst: 5_650 },
      spare: false,
    },
    {
      index: 2,
      template: 'clean',
      start: 8_200,
      commit: { side: 'R', appear: 8_200, lock: 9_300, gate: 10_600 },
      decoy: null,
      spare: false,
    },
    {
      index: 3,
      template: 'split',
      start: 11_500,
      commit: { side: 'L', appear: 11_500, lock: 12_800, gate: 14_000 },
      decoy: { side: 'R', appear: 11_500, hollow: 11_900, burst: 12_550 },
      spare: false,
    },
  ],
};

export const ATTRACT_SCRIPT: readonly { at: number; call: Call }[] = [
  { at: 2_420, call: 'R' },
  { at: 5_050, call: 'R' },
  { at: 9_560, call: 'R' },
  { at: 13_060, call: 'L' },
];
