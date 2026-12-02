import { RIPPLE_MS } from '../core/rules.ts';
import type { Beat, Outcome } from '../core/types.ts';
import type { Chute } from './layout.ts';

export const IMPACT_TRAVEL_MS = 70;
export const HIT_STOP_MS = 75;
export const ESCAPE_FADE_MS = 520;
export const BURST_MS = 460;
export const LOCK_FLASH_MS = 220;

export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const smooth = (x: number) => {
  const k = clamp01(x);
  return k * k * (3 - 2 * k);
};
export const easeIn = (x: number) => clamp01(x) ** 2;
export const easeOut = (x: number) => 1 - (1 - clamp01(x)) ** 3;

export type CommitPhase = 'ripple' | 'compress' | 'drain' | 'impact' | 'shattered' | 'escaped';

export interface CommitView {
  phase: CommitPhase;
  y: number;
  form: number;
  locked: boolean;
  lockFlash: number;
  squash: number;
  alpha: number;
  remaining: number;
}

export interface DecoyView {
  phase: 'ripple' | 'hollow' | 'burst';
  y: number;
  k: number;
  alpha: number;
}

function drainY(beat: Beat, chute: Chute, t: number): number {
  const c = beat.commit;
  const k = (t - c.lock) / (c.gate - c.lock);
  return chute.railTop + (chute.gate - chute.packH * 0.5 - chute.railTop) * k;
}

export function commitView(beat: Beat, outcome: Outcome | null, chute: Chute, t: number): CommitView | null {
  const c = beat.commit;
  if (t < c.appear) return null;
  const caught = outcome && (outcome.kind === 'stopped' || outcome.kind === 'spare-save') ? outcome : null;
  const rippleEnd = c.appear + Math.min(RIPPLE_MS, (c.lock - c.appear) * 0.45);
  const stopY = chute.gate - chute.packH * 0.5 - 8;
  if (caught && t >= caught.at) {
    const startY = drainY(beat, chute, caught.at);
    const travel = clamp01((t - caught.at) / IMPACT_TRAVEL_MS);
    const impactAt = caught.at + IMPACT_TRAVEL_MS;
    if (t < impactAt + HIT_STOP_MS) {
      return { phase: 'impact', y: startY + (stopY - startY) * easeIn(travel), form: 1, locked: true, lockFlash: 0, squash: t >= impactAt ? 1 : 0, alpha: 1, remaining: 0 };
    }
    return t < impactAt + HIT_STOP_MS + 900
      ? { phase: 'shattered', y: stopY, form: 1, locked: true, lockFlash: 0, squash: 1, alpha: 0, remaining: 0 }
      : null;
  }
  if (t < rippleEnd) {
    return { phase: 'ripple', y: chute.mouth + (t - c.appear) * 0.012, form: 0, locked: false, lockFlash: 0, squash: 0, alpha: 1, remaining: 1 };
  }
  if (t < c.lock) {
    const k = (t - rippleEnd) / (c.lock - rippleEnd);
    const y0 = chute.mouth + (rippleEnd - c.appear) * 0.012;
    return { phase: 'compress', y: y0 + (chute.railTop - y0) * easeIn(k), form: smooth(k * 1.15), locked: false, lockFlash: 0, squash: 0, alpha: 1, remaining: 1 };
  }
  if (t <= c.gate) {
    return {
      phase: 'drain',
      y: drainY(beat, chute, t),
      form: 1,
      locked: true,
      lockFlash: 1 - clamp01((t - c.lock) / LOCK_FLASH_MS),
      squash: 0,
      alpha: 1,
      remaining: 1 - (t - c.lock) / (c.gate - c.lock),
    };
  }
  const k = (t - c.gate) / ESCAPE_FADE_MS;
  if (k > 1) return null;
  const speed = (chute.gate - chute.packH * 0.5 - chute.railTop) / (c.gate - c.lock);
  return { phase: 'escaped', y: chute.gate - chute.packH * 0.5 + (t - c.gate) * speed * 1.6, form: 1, locked: false, lockFlash: 0, squash: 0, alpha: 1 - k, remaining: 0 };
}

export function decoyView(beat: Beat, chute: Chute, t: number): DecoyView | null {
  const d = beat.decoy;
  if (!d || t < d.appear) return null;
  const travel = (chute.railTop - chute.mouth) * 0.34;
  const yAt = (tt: number) => chute.mouth + travel * smooth((tt - d.appear) / (d.burst - d.appear + 200));
  if (t < d.hollow) return { phase: 'ripple', y: yAt(t), k: 0, alpha: 1 };
  if (t < d.burst) return { phase: 'hollow', y: yAt(t), k: clamp01((t - d.hollow) / 180), alpha: 1 };
  const k = (t - d.burst) / BURST_MS;
  if (k > 1) return null;
  return { phase: 'burst', y: yAt(d.burst), k, alpha: 1 - k };
}

export interface GateSlam {
  side: 'L' | 'R';
  at: number;
  holds: boolean;
  releaseAt: number;
}

export function gateClosure(slams: readonly GateSlam[], side: 'L' | 'R', t: number): number {
  let c = 0;
  for (const s of slams) {
    if (s.side !== side || t < s.at) continue;
    const close = clamp01((t - s.at) / 55);
    const open = s.holds ? clamp01((t - s.releaseAt) / 240) : clamp01((t - s.at - 300) / 200);
    c = Math.max(c, close * (1 - easeOut(open)));
  }
  return c;
}
