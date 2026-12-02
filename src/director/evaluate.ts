import {
  DECOY_CLEAR_BEFORE_LOCK_MS,
  FIRST_STOP_BY_MS,
  MIN_BEATS,
  MIN_BREATH_MS,
  OPENING_COMMITS,
  OPENING_WINDOW_MS,
  RIPPLE_MS,
  RUN_MS,
  SPARE_UNLOCK_BEAT,
  WINDOW_FLOOR_MS,
} from '../core/rules.ts';
import type { Schedule } from '../core/types.ts';

export type ViolationCode =
  | 'overlap'
  | 'out-of-run'
  | 'window-below-floor'
  | 'opening-window'
  | 'first-stop-late'
  | 'no-restraint-beat'
  | 'decoy-alive-at-lock'
  | 'bad-lifecycle'
  | 'spare-too-early'
  | 'too-few-beats'
  | 'no-side-variety';

export interface Violation {
  code: ViolationCode;
  beat: number | null;
  detail: string;
}

export function checkSchedule(schedule: Schedule): Violation[] {
  const out: Violation[] = [];
  const v = (code: ViolationCode, beat: number | null, detail: string) => out.push({ code, beat, detail });
  const beats = schedule.beats;
  if (beats.length < MIN_BEATS) v('too-few-beats', null, `${beats.length} < ${MIN_BEATS}`);

  beats.forEach((b, i) => {
    const c = b.commit;
    const lockWindow = c.gate - c.lock;
    const start = Math.min(c.appear, b.decoy?.appear ?? Infinity);
    if (b.index !== i) v('bad-lifecycle', i, `index ${b.index}`);
    if (b.start !== start) v('bad-lifecycle', i, `start ${b.start} != first appearance ${start}`);
    if (b.start < 0 || c.gate > RUN_MS) v('out-of-run', i, `[${b.start}, ${c.gate}] outside [0, ${RUN_MS}]`);
    if (c.lock - c.appear < RIPPLE_MS) v('bad-lifecycle', i, `commit locks ${c.lock - c.appear} ms after appearing`);
    if (lockWindow < WINDOW_FLOOR_MS) v('window-below-floor', i, `${lockWindow} ms < ${WINDOW_FLOOR_MS} ms`);
    if (i < OPENING_COMMITS && lockWindow < OPENING_WINDOW_MS) v('opening-window', i, `${lockWindow} ms < ${OPENING_WINDOW_MS} ms`);
    if (b.spare && i < SPARE_UNLOCK_BEAT) v('spare-too-early', i, 'spare open in opening beats');
    const d = b.decoy;
    if (d) {
      if (!(d.appear < d.hollow && d.hollow < d.burst)) v('bad-lifecycle', i, 'decoy lifecycle out of order');
      if (d.burst > c.lock - DECOY_CLEAR_BEFORE_LOCK_MS) v('decoy-alive-at-lock', i, `decoy bursts ${c.lock - d.burst} ms before lock`);
      if (d.side === c.side && d.burst > c.appear) v('bad-lifecycle', i, 'same-side decoy still in chute when commit appears');
    }
    const prev = beats[i - 1];
    if (prev && b.start < prev.commit.gate + MIN_BREATH_MS) {
      v('overlap', i, `starts ${b.start - prev.commit.gate} ms after beat ${i - 1} gate`);
    }
  });

  const first = beats[0];
  if (first && (first.decoy || first.commit.lock + 1_000 > FIRST_STOP_BY_MS)) {
    v('first-stop-late', 0, 'first beat must be a clean commit callable a full second before 5 s');
  }
  if (beats[1] && !beats[1].decoy) v('no-restraint-beat', 1, 'second beat must carry a feint');
  const sameSide = beats.some((b) => b.decoy && b.decoy.side === b.commit.side);
  const crossSide = beats.some((b) => b.decoy && b.decoy.side !== b.commit.side);
  const clean = beats.some((b) => !b.decoy);
  if (!(sameSide && crossSide && clean)) v('no-side-variety', null, `same=${sameSide} cross=${crossSide} clean=${clean}`);
  return out;
}
