import type { Call, Side } from '../core/types.ts';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Chute {
  side: Side;
  cx: number;
  w: number;
  top: number;
  mouth: number;
  railTop: number;
  gate: number;
  bottom: number;
  housing: 'left' | 'right';
  r0: number;
  packW: number;
  packH: number;
}

export interface Layout {
  w: number;
  h: number;
  compact: boolean;
  top: Rect;
  board: Rect;
  controls: Rect;
  chutes: Record<Side, Chute>;
  buttons: Record<Call, Rect>;
  stampFont: number;
  labelFont: number;
  numberFont: number;
  spine: Rect;
}

export function hitButton(l: Layout, x: number, y: number): Call | null {
  for (const key of ['L', 'B', 'R'] as const) {
    const r = l.buttons[key];
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return key;
  }
  return null;
}

export function hitChute(l: Layout, x: number, y: number): Side | null {
  if (y < l.board.y || y > l.board.y + l.board.h) return null;
  for (const side of ['L', 'R'] as const) {
    const c = l.chutes[side];
    if (Math.abs(x - c.cx) <= c.w * 0.75) return side;
  }
  return null;
}

export function computeLayout(w: number, h: number): Layout {
  const compact = w / h < 0.9;
  const topH = compact ? Math.round(Math.min(150, h * 0.16)) : Math.round(Math.min(170, Math.max(118, h * 0.17)));
  const controlsH = compact ? Math.round(Math.min(132, h * 0.15)) : Math.round(Math.min(150, Math.max(110, h * 0.15)));
  const pad = compact ? 10 : 18;
  const boardW = compact ? w - pad * 2 : Math.min(w - pad * 2, Math.max(640, Math.min(900, h * 1.02)));
  const board: Rect = { x: Math.round((w - boardW) / 2), y: topH + 4, w: Math.round(boardW), h: h - topH - controlsH - 12 };
  const chuteW = compact ? Math.round(board.w * 0.33) : Math.round(Math.min(230, board.w * 0.27));
  const offset = compact ? Math.round(board.w * 0.255) : Math.round(board.w * 0.26);
  const cx = board.x + board.w / 2;
  const inner = { top: board.y + 22, bottom: board.y + board.h - 16 };
  const span = inner.bottom - inner.top;
  const mkChute = (side: Side): Chute => ({
    side,
    cx: side === 'L' ? cx - offset : cx + offset,
    w: chuteW,
    top: inner.top,
    mouth: inner.top + span * 0.1,
    railTop: inner.top + span * 0.5,
    gate: inner.top + span * 0.86,
    bottom: inner.bottom,
    housing: side === 'L' ? 'left' : 'right',
    r0: chuteW * 0.34,
    packW: chuteW * 0.56,
    packH: Math.min(chuteW * 0.4, span * 0.09),
  });
  const controls: Rect = { x: 0, y: h - controlsH, w, h: controlsH };
  const btnH = Math.round(controlsH * (compact ? 0.7 : 0.66));
  const btnY = Math.round(controls.y + (controlsH - btnH) / 2 - 2);
  const sideW = compact ? Math.round((w - pad * 2 - 16) * 0.37) : Math.round(Math.min(260, chuteW * 1.12));
  const midW = compact ? Math.round(w - pad * 2 - 16 - sideW * 2) : Math.round(Math.min(200, chuteW * 0.86));
  const buttons: Record<Call, Rect> = compact
    ? {
        L: { x: pad, y: btnY, w: sideW, h: btnH },
        B: { x: pad + sideW + 8, y: btnY, w: midW, h: btnH },
        R: { x: w - pad - sideW, y: btnY, w: sideW, h: btnH },
      }
    : {
        L: { x: Math.round(cx - offset - sideW / 2), y: btnY, w: sideW, h: btnH },
        B: { x: Math.round(cx - midW / 2), y: btnY, w: midW, h: btnH },
        R: { x: Math.round(cx + offset - sideW / 2), y: btnY, w: sideW, h: btnH },
      };
  const spineL = cx - offset + chuteW / 2 + 14;
  const spineR = cx + offset - chuteW / 2 - 14;
  return {
    w,
    h,
    compact,
    top: { x: 0, y: 0, w, h: topH },
    board,
    controls,
    chutes: { L: mkChute('L'), R: mkChute('R') },
    buttons,
    stampFont: compact ? Math.round(Math.min(w * 0.115, topH * 0.4)) : Math.round(Math.min(topH * 0.58, w * 0.07)),
    labelFont: compact ? 12 : 14,
    numberFont: compact ? Math.round(topH * 0.26) : Math.round(topH * 0.34),
    spine: { x: spineL, y: board.y + 20, w: Math.max(0, spineR - spineL), h: board.h - 40 },
  };
}
