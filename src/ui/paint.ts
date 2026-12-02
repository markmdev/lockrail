import type { Chute, Layout } from './layout.ts';

export const COLORS = {
  bgTop: '#0d1014',
  bgBottom: '#06080a',
  plate: '#141a20',
  plateHi: '#1c232a',
  well: '#080b0e',
  line: '#2a333c',
  brass: '#c79c55',
  brassHi: '#ecca86',
  brassLo: '#6e5329',
  lure: '#f2a93b',
  lureDeep: '#a8661c',
  ivory: '#eef2ea',
  edge: '#41d4e2',
  edgeDeep: '#1b8c99',
  rib: '#22303a',
  ripple: '#aab6bb',
  breach: '#ff5d3f',
  text: '#e9ede6',
  dim: '#8793a0',
  faint: '#4a5560',
} as const;

export const COND = '"Avenir Next Condensed", "DIN Condensed", "sans-serif-condensed", "Roboto Condensed", "Arial Narrow", sans-serif';
export const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

export function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

export function octagon(ctx: CanvasRenderingContext2D, cx: number, cy: number, w: number, h: number, cut: number): void {
  const x0 = cx - w / 2;
  const y0 = cy - h / 2;
  ctx.beginPath();
  ctx.moveTo(x0 + cut, y0);
  ctx.lineTo(x0 + w - cut, y0);
  ctx.lineTo(x0 + w, y0 + cut);
  ctx.lineTo(x0 + w, y0 + h - cut);
  ctx.lineTo(x0 + w - cut, y0 + h);
  ctx.lineTo(x0 + cut, y0 + h);
  ctx.lineTo(x0, y0 + h - cut);
  ctx.lineTo(x0, y0 + cut);
  ctx.closePath();
}

export function screw(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, angle: number): void {
  const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
  g.addColorStop(0, COLORS.brassHi);
  g.addColorStop(1, COLORS.brassLo);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.6)';
  ctx.lineWidth = Math.max(1, r * 0.28);
  ctx.beginPath();
  ctx.moveTo(x - Math.cos(angle) * r * 0.7, y - Math.sin(angle) * r * 0.7);
  ctx.lineTo(x + Math.cos(angle) * r * 0.7, y + Math.sin(angle) * r * 0.7);
  ctx.stroke();
}

export function paintBackground(l: Layout, dpr: number): HTMLCanvasElement {
  const off = document.createElement('canvas');
  off.width = Math.round(l.w * dpr);
  off.height = Math.round(l.h * dpr);
  const ctx = off.getContext('2d')!;
  ctx.scale(dpr, dpr);
  const g = ctx.createLinearGradient(0, 0, 0, l.h);
  g.addColorStop(0, COLORS.bgTop);
  g.addColorStop(1, COLORS.bgBottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, l.w, l.h);

  ctx.fillStyle = 'rgba(255,255,255,0.018)';
  for (let y = 0; y < l.h; y += 3) ctx.fillRect(0, y, l.w, 1);

  ctx.fillStyle = COLORS.brassLo;
  ctx.fillRect(0, l.top.h - 2, l.w, 2);
  ctx.fillStyle = 'rgba(236,202,134,0.25)';
  ctx.fillRect(0, l.top.h - 3, l.w, 1);

  const b = l.board;
  rr(ctx, b.x, b.y, b.w, b.h, 16);
  const pg = ctx.createLinearGradient(0, b.y, 0, b.y + b.h);
  pg.addColorStop(0, '#171d23');
  pg.addColorStop(1, '#0f1317');
  ctx.fillStyle = pg;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = COLORS.brassLo;
  ctx.stroke();
  rr(ctx, b.x + 5, b.y + 5, b.w - 10, b.h - 10, 12);
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(236,202,134,0.18)';
  ctx.stroke();
  let s = 7;
  const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  ctx.save();
  rr(ctx, b.x + 6, b.y + 6, b.w - 12, b.h - 12, 12);
  ctx.clip();
  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = `rgba(255,255,255,${0.012 + rand() * 0.02})`;
    ctx.fillRect(b.x + rand() * b.w, b.y + rand() * b.h, 20 + rand() * 120, 1);
  }
  ctx.restore();
  const sr = l.compact ? 4 : 5;
  for (const [x, y] of [[b.x + 14, b.y + 14], [b.x + b.w - 14, b.y + 14], [b.x + 14, b.y + b.h - 14], [b.x + b.w - 14, b.y + b.h - 14]] as const) screw(ctx, x, y, sr, rand() * Math.PI);

  paintSpine(ctx, l.spine, rand);
  for (const side of ['L', 'R'] as const) paintChute(ctx, l.compact, l.chutes[side]);

  for (const key of ['L', 'B', 'R'] as const) {
    const r = l.buttons[key];
    rr(ctx, r.x - 5, r.y - 5, r.w + 10, r.h + 12, 18);
    ctx.fillStyle = COLORS.well;
    ctx.fill();
    ctx.strokeStyle = 'rgba(236,202,134,0.12)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  return off;
}

function paintSpine(ctx: CanvasRenderingContext2D, sp: Layout['spine'], rand: () => number): void {
  if (sp.w < 60) return;
  const cols = sp.w > 150 ? 3 : 2;
  const rows = Math.max(4, Math.floor(sp.h / 70));
  const jx = (i: number) => sp.x + (sp.w * (i + 0.5)) / cols;
  const jy = (j: number) => sp.y + 30 + ((sp.h - 60) * j) / (rows - 1);
  const jacks: [number, number][] = [];
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) jacks.push([jx(i), jy(j)]);
  for (const [x, y] of jacks) {
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.fillStyle = COLORS.brassLo;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = '#050607';
    ctx.fill();
  }
  const cords = ['#6b2d29', '#2c4b5c', '#4d5530', '#5a4a6a'];
  const used = new Set<number>();
  for (let k = 0; k < Math.min(4, Math.floor(jacks.length / 3)); k++) {
    let a = Math.floor(rand() * jacks.length);
    let z = Math.floor(rand() * jacks.length);
    while (used.has(a)) a = (a + 1) % jacks.length;
    used.add(a);
    while (used.has(z) || Math.abs(jacks[z]![1] - jacks[a]![1]) < 60) z = (z + 1) % jacks.length;
    used.add(z);
    const [x1, y1] = jacks[a]!;
    const [x2, y2] = jacks[z]!;
    const sag = 40 + rand() * 50;
    ctx.lineCap = 'round';
    for (const [w, c] of [[7, 'rgba(0,0,0,0.45)'], [5, cords[k]!], [1.5, 'rgba(255,255,255,0.16)']] as const) {
      ctx.beginPath();
      ctx.moveTo(x1 + (w === 7 ? 2 : 0), y1 + (w === 7 ? 3 : 0));
      ctx.bezierCurveTo(x1 + 10, Math.max(y1, y2) + sag, x2 - 10, Math.max(y1, y2) + sag, x2, y2);
      ctx.strokeStyle = c;
      ctx.lineWidth = w;
      ctx.stroke();
    }
    for (const [x, y] of [[x1, y1], [x2, y2]] as const) {
      rr(ctx, x - 5, y - 9, 10, 14, 3);
      ctx.fillStyle = COLORS.brass;
      ctx.fill();
    }
  }
}

function paintChute(ctx: CanvasRenderingContext2D, compact: boolean, c: Chute): void {
  const x0 = c.cx - c.w / 2;
  rr(ctx, x0, c.top, c.w, c.bottom - c.top, 14);
  const g = ctx.createLinearGradient(x0, 0, x0 + c.w, 0);
  g.addColorStop(0, '#050709');
  g.addColorStop(0.5, '#0c1014');
  g.addColorStop(1, '#050709');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#2b333b';
  ctx.stroke();

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x0 - 8, c.top - 6);
  ctx.lineTo(x0 + c.w + 8, c.top - 6);
  ctx.lineTo(x0 + c.w - 10, c.top + 26);
  ctx.lineTo(x0 + 10, c.top + 26);
  ctx.closePath();
  const fg = ctx.createLinearGradient(0, c.top - 6, 0, c.top + 26);
  fg.addColorStop(0, COLORS.brassHi);
  fg.addColorStop(1, COLORS.brassLo);
  ctx.fillStyle = fg;
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = 2;
  for (let i = 1; i < 8; i++) {
    const x = x0 + 14 + ((c.w - 28) * i) / 8;
    ctx.beginPath();
    ctx.moveTo(x, c.top + 2);
    ctx.lineTo(x, c.top + 19);
    ctx.stroke();
  }
  ctx.restore();

  const railX = [c.cx - c.packW / 2 - 9, c.cx + c.packW / 2 + 9];
  for (const x of railX) {
    ctx.fillStyle = COLORS.brassLo;
    ctx.fillRect(x - 3, c.railTop - 8, 6, c.gate - c.railTop + 8);
    ctx.fillStyle = 'rgba(236,202,134,0.45)';
    ctx.fillRect(x - 3, c.railTop - 8, 1.5, c.gate - c.railTop + 8);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    for (let y = c.railTop + 6; y < c.gate - 4; y += 16) ctx.fillRect(x - 3, y, 6, 2);
  }
  ctx.fillStyle = COLORS.brass;
  for (const x of railX) {
    rr(ctx, x - 9, c.railTop - 12, 18, 8, 2);
    ctx.fill();
  }

  ctx.fillStyle = 'rgba(0,0,0,0.75)';
  ctx.fillRect(x0 + 2, c.gate - 3, c.w - 4, 8);
  const hw = compact ? 22 : Math.max(30, c.w * 0.18);
  const hx = c.housing === 'left' ? x0 - hw + 6 : x0 + c.w - 6;
  rr(ctx, hx, c.gate - 26, hw, 52, 8);
  const hg = ctx.createLinearGradient(0, c.gate - 26, 0, c.gate + 26);
  hg.addColorStop(0, '#2a3036');
  hg.addColorStop(1, '#151a1f');
  ctx.fillStyle = hg;
  ctx.fill();
  ctx.strokeStyle = COLORS.brassLo;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = COLORS.brass;
  ctx.font = `800 ${Math.round(hw * 0.62)}px ${COND}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(c.side === 'L' ? '1' : '2', hx + hw / 2, c.gate + 1);

  ctx.fillStyle = 'rgba(255,93,63,0.07)';
  rr(ctx, x0 + 6, c.gate + 12, c.w - 12, c.bottom - c.gate - 18, 8);
  ctx.fill();

  ctx.fillStyle = 'rgba(199,156,85,0.42)';
  ctx.font = `700 ${compact ? 9 : 11}px ${SANS}`;
  ctx.save();
  const lx = c.housing === 'left' ? x0 - 9 : x0 + c.w + 9;
  ctx.translate(lx, (c.railTop + c.gate) / 2);
  ctx.rotate(c.housing === 'left' ? -Math.PI / 2 : Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.fillText('L O C K   R A I L', 0, 0);
  ctx.restore();
}
