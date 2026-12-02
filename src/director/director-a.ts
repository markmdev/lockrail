import { mulberry32, shuffled, type Rng } from '../core/rng.ts';
import { DECOY_CLEAR_BEFORE_LOCK_MS, RIPPLE_MS, RUN_END_MARGIN_MS, RUN_MS, SPARE_UNLOCK_BEAT, WINDOW_FLOOR_MS } from '../core/rules.ts';
import { other, type Beat, type Director, type Schedule, type Side, type TemplateId } from '../core/types.ts';

export interface TempoBand {
  name: string;
  fromBeat: number;
  form: number;
  windows: readonly number[];
  windowStep: number;
  lead: number;
  gap: number;
}

export const TEMPO_BANDS: readonly TempoBand[] = [
  { name: 'teach', fromBeat: 0, form: 1_300, windows: [1_600, 1_500, 1_400], windowStep: 0, lead: 600, gap: 1_150 },
  { name: 'build', fromBeat: 3, form: 1_100, windows: [1_250, 1_200, 1_150, 1_100], windowStep: 0, lead: 520, gap: 1_050 },
  { name: 'press', fromBeat: 7, form: 950, windows: [1_000, 950, 900, 850], windowStep: 0, lead: 460, gap: 950 },
  { name: 'peak', fromBeat: 11, form: 850, windows: [800], windowStep: 25, lead: 420, gap: 900 },
];

export const FIRST_BEAT_AT = 700;

export const TEMPLATE_DECK: readonly TemplateId[] = [
  'clean', 'clean',
  'feint-cross', 'feint-cross', 'feint-cross', 'feint-cross', 'feint-cross',
  'feint-same', 'feint-same',
  'late-bait',
  'split', 'split',
];

export function bandFor(index: number): TempoBand {
  let band = TEMPO_BANDS[0]!;
  for (const b of TEMPO_BANDS) if (index >= b.fromBeat) band = b;
  return band;
}

export function windowFor(index: number): number {
  const band = bandFor(index);
  const k = index - band.fromBeat;
  const listed = band.windows[Math.min(k, band.windows.length - 1)]!;
  const extra = Math.max(0, k - band.windows.length + 1) * band.windowStep;
  return Math.max(WINDOW_FLOOR_MS, listed - extra);
}

export function buildBeat(index: number, template: TemplateId, side: Side, start: number): Beat {
  const band = bandFor(index);
  const form = band.form;
  const lockWindow = windowFor(index);
  const spare = index >= SPARE_UNLOCK_BEAT;
  const commitAt = (appear: number) => ({ side, appear, lock: appear + form, gate: appear + form + lockWindow });
  switch (template) {
    case 'clean':
      return { index, template, start, commit: commitAt(start), decoy: null, spare };
    case 'feint-cross': {
      const commit = commitAt(start + band.lead);
      const burst = commit.appear + Math.round(form * 0.5);
      return { index, template, start, commit, decoy: { side: other(side), appear: start, hollow: start + RIPPLE_MS, burst }, spare };
    }
    case 'feint-same': {
      const burst = start + RIPPLE_MS + band.lead;
      const commit = commitAt(burst + 100);
      return { index, template, start, commit, decoy: { side, appear: start, hollow: start + RIPPLE_MS, burst }, spare };
    }
    case 'late-bait': {
      const commit = commitAt(start);
      const appear = start + 150;
      const hollow = appear + 300;
      const burst = Math.min(hollow + 500, commit.lock - DECOY_CLEAR_BEFORE_LOCK_MS - 50);
      return { index, template, start, commit, decoy: { side: other(side), appear, hollow, burst }, spare };
    }
    case 'split': {
      const commit = commitAt(start);
      const burst = start + RIPPLE_MS + Math.round((form - RIPPLE_MS) * 0.5);
      return { index, template, start, commit, decoy: { side: other(side), appear: start, hollow: start + RIPPLE_MS, burst }, spare };
    }
  }
}

function pickSide(rng: Rng): Side {
  return rng() < 0.5 ? 'L' : 'R';
}

export const directorA: Director = {
  id: 'A',
  schedule(seed: number): Schedule {
    const rng = mulberry32(seed ^ 0xa11ce);
    const beats: Beat[] = [];
    let deck: TemplateId[] = [];
    let start = FIRST_BEAT_AT;
    for (let index = 0; ; index++) {
      let template: TemplateId;
      if (index === 0) template = 'clean';
      else if (index === 1) template = rng() < 0.5 ? 'feint-cross' : 'feint-same';
      else {
        if (deck.length === 0) deck = shuffled(TEMPLATE_DECK, rng);
        template = deck.pop()!;
      }
      const beat = buildBeat(index, template, pickSide(rng), start);
      if (beat.commit.gate > RUN_MS - RUN_END_MARGIN_MS) break;
      beats.push(beat);
      start = beat.commit.gate + bandFor(index).gap;
    }
    return { director: 'A', seed, beats };
  },
};
