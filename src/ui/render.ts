import type { Phase, ResultsCard, KioskBest } from '../core/booth.ts';
import { IDLE_MS, STREAK_CAP } from '../core/rules.ts';
import type { Beat, Call, Outcome, OutcomeKind, Schedule, Side, SpareState } from '../core/types.ts';
import { computeLayout, type Chute, type Layout } from './layout.ts';
import { Particles } from './particles.ts';
import {
  HIT_STOP_MS,
  IMPACT_TRAVEL_MS,
  clamp01,
  commitView,
  decoyView,
  easeOut,
  gateClosure,
  type CommitView,
  type DecoyView,
  type GateSlam,
} from './scene.ts';
import { COLORS, COND, SANS, octagon, paintBackground, rr, screw } from './paint.ts';

export interface Frame {
  phase: Phase;
  session: number;
  fieldT: number;
  phaseAge: number;
  schedule: Schedule | null;
  outcomes: readonly (Outcome | null)[];
  score: number;
  streak: number;
  spare: SpareState;
  timeLeftMs: number;
  results: ResultsCard | null;
  best: KioskBest;
}

interface Stamp {
  kind: OutcomeKind;
  at: number;
  points: number;
  streak: number;
  lostStreak: boolean;
}

const STAMP_MS = 1_150;

const STAMP_TEXT: Record<OutcomeKind, string> = {
  stopped: 'STOPPED',
  'spare-save': 'SPARE SAVE',
  'bit-fake': 'BIT ON THE FAKE',
  'too-early': 'TOO EARLY',
  'wrong-gate': 'WRONG GATE',
  breached: 'BREACHED',
};

function fmtScore(n: number): string {
  return n.toLocaleString('en-US');
}

export class Stage {
  layout: Layout;
  reducedMotion = false;
  readonly particles = new Particles();
  private slams: GateSlam[] = [];
  private stamp: Stamp | null = null;
  private pendingImpacts: { side: Side; at: number; spare: boolean }[] = [];
  private pendingBreaches: { side: Side; at: number }[] = [];
  private freezeUntil = -Infinity;
  private presses: Record<Call, { at: number; ghost: boolean }> = { L: { at: -1e9, ghost: false }, R: { at: -1e9, ghost: false }, B: { at: -1e9, ghost: false } };
  private bg: HTMLCanvasElement | null = null;
  private lastFieldT = 0;
  private session = -1;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly canvas: HTMLCanvasElement;
  private dpr = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.layout = computeLayout(1, 1);
  }

  resize(w: number, h: number, dpr: number): void {
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.layout = computeLayout(w, h);
    this.bg = null;
  }

  reset(session: number, fieldT: number): void {
    this.session = session;
    this.particles.clear();
    this.slams = [];
    this.stamp = null;
    this.pendingImpacts = [];
    this.pendingBreaches = [];
    this.freezeUntil = -Infinity;
    this.lastFieldT = fieldT;
  }

  pressed(call: Call, fieldT: number, ghost: boolean): void {
    this.presses[call] = { at: fieldT, ghost };
  }

  outcome(o: Outcome, gates: readonly Side[], schedule: Schedule): void {
    const beat = schedule.beats[o.beat]!;
    const caught = o.kind === 'stopped' || o.kind === 'spare-save';
    const next = schedule.beats[o.beat + 1];
    const releaseAt = Math.min(beat.commit.gate + 650, next ? next.start - 80 : beat.commit.gate + 650);
    for (const side of gates) {
      this.slams.push({ side, at: o.at, holds: caught && (side === beat.commit.side || o.kind === 'spare-save'), releaseAt });
      if (!caught) this.dust(side);
    }
    if (o.call) this.presses[o.call] = { at: o.at, ghost: this.presses[o.call].ghost && this.presses[o.call].at === o.at };
    if (caught) this.pendingImpacts.push({ side: beat.commit.side, at: o.at + IMPACT_TRAVEL_MS, spare: o.kind === 'spare-save' });
    else this.pendingBreaches.push({ side: beat.commit.side, at: beat.commit.gate });
    const prevStreak = this.stamp?.streak ?? 0;
    this.stamp = { kind: o.kind, at: o.at, points: o.points, streak: o.streak, lostStreak: !caught && prevStreak > 0 };
    this.slams = this.slams.filter((s) => s.at > o.at - 4_000);
  }

  get stampKind(): OutcomeKind | null {
    return this.stamp ? this.stamp.kind : null;
  }

  draw(f: Frame): void {
    const ctx = this.ctx;
    const l = this.layout;
    if (f.session !== this.session) this.reset(f.session, f.fieldT);
    const dt = Math.min(50, Math.max(0, f.fieldT - this.lastFieldT));
    this.lastFieldT = f.fieldT;
    this.spawnDue(f.fieldT);
    this.particles.step(f.fieldT < this.freezeUntil ? 0 : dt);

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (!this.bg) this.bg = paintBackground(this.layout, this.dpr);
    ctx.drawImage(this.bg, 0, 0, l.w, l.h);

    const beats = f.schedule ? this.visibleBeats(f.schedule, f.fieldT) : [];
    for (const side of ['L', 'R'] as const) this.drawRailMeter(l.chutes[side], beats, f);
    for (const b of beats) {
      const d = decoyView(b, l.chutes[b.decoy?.side ?? 'L'], f.fieldT);
      if (d) this.drawDecoy(l.chutes[b.decoy!.side], d, f.fieldT);
    }
    for (const b of beats) this.drawBreach(l.chutes[b.commit.side], b, f.outcomes[b.index] ?? null, f.fieldT);
    for (const b of beats) {
      const chute = l.chutes[b.commit.side];
      const v = commitView(b, f.outcomes[b.index] ?? null, chute, f.fieldT);
      if (v) this.drawCommit(chute, v, f.fieldT);
    }
    for (const side of ['L', 'R'] as const) this.drawGate(l.chutes[side], gateClosure(this.slams, side, f.fieldT));
    this.drawParticles();
    if (f.phase === 'results') this.drawResults(f);
    this.drawTopBand(f);
    this.drawButtons(f);
    if (f.phase === 'attract') this.drawAttract(f);
  }

  private visibleBeats(s: Schedule, t: number): Beat[] {
    return s.beats.filter((b) => b.start <= t + 1 && t <= b.commit.gate + 1_400);
  }

  private spawnDue(t: number): void {
    const l = this.layout;
    const rm = this.reducedMotion;
    while (this.pendingImpacts.length && this.pendingImpacts[0]!.at <= t) {
      const p = this.pendingImpacts.shift()!;
      const c = l.chutes[p.side];
      const y = c.gate - 10;
      const scale = c.w / 220;
      this.particles.burst(this.session, c.cx, y - c.packH * 0.3, 'chip', rm ? 8 : 26, { angle: -Math.PI / 2, spread: Math.PI * 0.95, speed: 0.55 * scale, life: 700, size: 9 * scale, colors: [COLORS.ivory, COLORS.ivory, COLORS.edge, '#cfd8d2'] }, Math.random);
      const away = c.housing === 'left' ? 0 : Math.PI;
      this.particles.burst(this.session, c.housing === 'left' ? c.cx - c.w / 2 : c.cx + c.w / 2, y, 'spark', rm ? 6 : 22, { angle: away + (c.housing === 'left' ? 0.25 : -0.25), spread: 0.9, speed: 0.95 * scale, life: 420, size: 13 * scale, colors: [COLORS.brassHi, '#fff1c8', COLORS.brass] }, Math.random);
      this.freezeUntil = p.at + HIT_STOP_MS;
    }
    while (this.pendingBreaches.length && this.pendingBreaches[0]!.at <= t) {
      const p = this.pendingBreaches.shift()!;
      const c = l.chutes[p.side];
      this.particles.burst(this.session, c.cx, c.gate + 6, 'spark', rm ? 4 : 14, { angle: Math.PI / 2, spread: 1.6, speed: 0.5 * (c.w / 220), life: 380, size: 10, colors: [COLORS.breach, '#ffb199'] }, Math.random);
    }
  }

  private dust(side: Side): void {
    const c = this.layout.chutes[side];
    this.particles.burst(this.session, c.cx, c.gate - 4, 'dust', this.reducedMotion ? 3 : 9, { angle: -Math.PI / 2, spread: Math.PI * 1.2, speed: 0.12, life: 520, size: 7, colors: ['#5b6670', '#6f7a83'] }, Math.random);
  }


  private drawRailMeter(c: Chute, beats: Beat[], f: Frame): void {
    const ctx = this.ctx;
    for (const b of beats) {
      if (b.commit.side !== c.side) continue;
      const o = f.outcomes[b.index] ?? null;
      if (f.fieldT < b.commit.lock || f.fieldT > b.commit.gate || (o && o.at <= f.fieldT)) continue;
      const v = commitView(b, o, c, f.fieldT);
      if (!v) continue;
      const from = v.y + c.packH / 2;
      for (const x of [c.cx - c.packW / 2 - 9, c.cx + c.packW / 2 + 9]) {
        const g = ctx.createLinearGradient(0, from, 0, c.gate);
        g.addColorStop(0, 'rgba(65,212,226,0.95)');
        g.addColorStop(1, 'rgba(65,212,226,0.35)');
        ctx.fillStyle = g;
        ctx.fillRect(x - 2, from, 4, Math.max(0, c.gate - from));
      }
    }
  }

  private drawRipple(cx: number, cy: number, r: number, t: number, alpha: number): void {
    const ctx = this.ctx;
    const wob = this.reducedMotion ? 0 : 1;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = COLORS.ripple;
    for (let i = 0; i < 3; i++) {
      const rad = r * (0.45 + i * 0.27) + Math.sin(t * 0.011 + i * 1.7) * 3 * wob;
      ctx.lineWidth = 2.6 - i * 0.5;
      ctx.globalAlpha = alpha * (0.9 - i * 0.22);
      ctx.beginPath();
      ctx.ellipse(cx, cy, rad, rad * 0.62, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = alpha * 0.8;
    ctx.fillStyle = COLORS.ripple;
    ctx.beginPath();
    ctx.arc(cx, cy, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawDecoy(c: Chute, v: DecoyView, t: number): void {
    const ctx = this.ctx;
    if (v.phase === 'ripple') {
      this.drawRipple(c.cx, v.y, c.r0, t, 1);
      return;
    }
    const r = c.r0 * (0.98 + 0.1 * v.k) + (this.reducedMotion ? 0 : Math.sin(t * 0.009) * 2.5);
    ctx.save();
    ctx.lineCap = 'round';
    if (v.phase === 'hollow') {
      const snap = this.reducedMotion ? 0 : 1 - v.k;
      const ring = r * (1 + 0.06 * snap);
      const lw = Math.max(5, c.w * 0.034);
      const dash = [ring * 0.46, ring * 0.3];
      const offset = this.reducedMotion ? 0 : -t * 0.05;
      ctx.fillStyle = COLORS.well;
      ctx.beginPath();
      ctx.arc(c.cx, v.y, ring + lw, 0, Math.PI * 2);
      ctx.fill();
      ctx.setLineDash(dash);
      ctx.lineDashOffset = offset;
      ctx.strokeStyle = '#000';
      ctx.lineWidth = lw + 4;
      ctx.beginPath();
      ctx.arc(c.cx, v.y, ring, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = COLORS.lure;
      ctx.lineWidth = lw;
      ctx.stroke();
      ctx.setLineDash([3, 8]);
      ctx.lineDashOffset = 0;
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = COLORS.lure;
      ctx.beginPath();
      ctx.arc(c.cx, v.y, ring * 0.56, 0, Math.PI * 2);
      ctx.stroke();
      if (snap > 0) {
        ctx.setLineDash([]);
        ctx.globalAlpha = snap;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(c.cx, v.y, ring + lw + 10 * (1 - snap), 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
      return;
    }
    const n = 10;
    const spread = easeOut(v.k) * c.r0 * (this.reducedMotion ? 0.5 : 1.25);
    ctx.beginPath();
    ctx.rect(c.cx - c.w / 2, c.top, c.w, c.bottom - c.top);
    ctx.clip();
    ctx.globalAlpha = v.alpha;
    ctx.strokeStyle = COLORS.lure;
    ctx.lineWidth = Math.max(5, c.w * 0.034) * (1 - v.k * 0.5);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const ox = Math.cos(a + 0.3) * spread;
      const oy = Math.sin(a + 0.3) * spread + (this.reducedMotion ? 0 : v.k * v.k * 30);
      ctx.beginPath();
      ctx.arc(c.cx + ox, v.y + oy, r, a, a + (Math.PI * 2) / n * 0.55);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawCommit(c: Chute, v: CommitView, t: number): void {
    const ctx = this.ctx;
    if (v.phase === 'shattered') return;
    if (v.phase === 'ripple') {
      this.drawRipple(c.cx, v.y, c.r0, t, 1);
      return;
    }
    ctx.save();
    ctx.globalAlpha = v.alpha;
    if (v.phase === 'compress' && v.form < 1) this.drawRipple(c.cx, v.y, c.r0 * (1 - v.form * 0.45), t, 1 - v.form);
    const f = Math.max(0.05, v.form);
    const w = c.packW * (1.35 - 0.35 * f) * (1 + v.squash * 0.16);
    const h = c.packH * (1.25 - 0.25 * f) * (1 - v.squash * 0.28);
    const y = v.y;
    if (v.locked) {
      ctx.fillStyle = COLORS.brass;
      for (const sx of [-1, 1]) {
        rr(ctx, c.cx + sx * (w / 2 + 2) - (sx < 0 ? 12 : 0), y - 6, 12, 12, 2);
        ctx.fill();
      }
    }
    octagon(ctx, c.cx, y, w, h, h * 0.28);
    ctx.globalAlpha = v.alpha * f;
    ctx.fillStyle = COLORS.ivory;
    ctx.fill();
    ctx.globalAlpha = v.alpha;
    ctx.lineWidth = 2 + 3 * f;
    ctx.strokeStyle = COLORS.edge;
    ctx.stroke();
    if (f > 0.6) {
      ctx.globalAlpha = v.alpha * (f - 0.6) / 0.4;
      octagon(ctx, c.cx, y, w - 12, h - 10, (h - 10) * 0.26);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = COLORS.edgeDeep;
      ctx.stroke();
      ctx.fillStyle = COLORS.rib;
      for (let i = -1; i <= 1; i++) ctx.fillRect(c.cx - w * 0.28, y + i * h * 0.2 - 1.5, w * 0.56, 3);
    }
    ctx.restore();
    if (v.lockFlash > 0) {
      ctx.save();
      ctx.globalAlpha = v.lockFlash;
      ctx.strokeStyle = COLORS.ivory;
      ctx.lineWidth = 2;
      const grow = (1 - v.lockFlash) * 18;
      octagon(ctx, c.cx, y, w + grow * 2, h + grow, (h + grow) * 0.28);
      ctx.stroke();
      ctx.fillStyle = COLORS.ivory;
      for (const sx of [-1, 1]) ctx.fillRect(c.cx + sx * (w / 2 + 16 + grow), y - 1, sx * 12, 2);
      ctx.restore();
    }
  }

  private drawBreach(c: Chute, b: Beat, o: Outcome | null, t: number): void {
    if (o && (o.kind === 'stopped' || o.kind === 'spare-save')) return;
    const k = (t - b.commit.gate) / 520;
    if (k < 0 || k > 1) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = 1 - k;
    ctx.strokeStyle = COLORS.breach;
    ctx.lineWidth = 3;
    ctx.beginPath();
    const x0 = c.cx - c.w / 2 + 6;
    const steps = 9;
    for (let i = 0; i <= steps; i++) {
      const x = x0 + ((c.w - 12) * i) / steps;
      const y = c.gate + 1 + (i % 2 === 0 ? -6 : 6) * (1 - k * 0.5);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  private drawGate(c: Chute, closure: number): void {
    const ctx = this.ctx;
    const x0 = c.cx - c.w / 2;
    const span = c.w - 4;
    const len = span * closure;
    if (len < 1) return;
    const h = Math.max(16, c.w * 0.1);
    const x = c.housing === 'left' ? x0 + 2 : x0 + c.w - 2 - len;
    const g = ctx.createLinearGradient(0, c.gate - h / 2, 0, c.gate + h / 2);
    g.addColorStop(0, COLORS.brassHi);
    g.addColorStop(0.55, COLORS.brass);
    g.addColorStop(1, COLORS.brassLo);
    ctx.fillStyle = g;
    rr(ctx, x, c.gate - h / 2 + 1, len, h, 3);
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    for (let i = 14; i < len - 6; i += 22) {
      const rx = c.housing === 'left' ? x + i : x + len - i;
      ctx.beginPath();
      ctx.arc(rx, c.gate + 1, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    const edgeX = c.housing === 'left' ? x + len - 3 : x;
    ctx.fillStyle = '#fff3d1';
    ctx.fillRect(edgeX, c.gate - h / 2 + 2, 3, h - 2);
  }

  private drawParticles(): void {
    const ctx = this.ctx;
    for (const p of this.particles.list) {
      const a = 1 - p.life / p.max;
      ctx.globalAlpha = Math.max(0, a);
      ctx.fillStyle = p.color;
      ctx.strokeStyle = p.color;
      if (p.kind === 'spark') {
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * p.size * 2, p.y - p.vy * p.size * 2);
        ctx.stroke();
      } else if (p.kind === 'chip') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.beginPath();
        ctx.moveTo(-p.size / 2, -p.size / 3);
        ctx.lineTo(p.size / 2, -p.size / 2);
        ctx.lineTo(p.size / 3, p.size / 2);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (1 + p.life / p.max), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  private drawTopBand(f: Frame): void {
    const ctx = this.ctx;
    const l = this.layout;
    const compact = l.compact;
    const rowY = compact ? 24 : l.top.h / 2;
    ctx.textBaseline = 'middle';

    if (f.phase === 'attract') {
      this.chip(compact ? 12 : 22, rowY - (compact ? 10 : 16), 'ATTRACT DEMO');
    } else {
      const secs = f.phase === 'results' ? 0 : Math.ceil(f.timeLeftMs / 1000);
      this.label(compact ? 12 : 28, rowY - (compact ? 12 : 30), 'TIME', 'left');
      this.digits(compact ? 12 : 28, rowY + (compact ? 7 : 12), `0:${String(secs).padStart(2, '0')}`, compact ? 24 : l.numberFont, 'left', secs <= 10 && f.phase === 'playing' ? COLORS.brassHi : COLORS.text);
    }

    const rx = l.w - (compact ? 12 : 28);
    if (f.phase === 'attract') {
      this.label(rx, rowY - (compact ? 12 : 30), 'KIOSK BEST', 'right');
      this.digits(rx, rowY + (compact ? 7 : 12), fmtScore(f.best.score), compact ? 24 : l.numberFont, 'right', COLORS.text);
    } else {
      this.label(rx, rowY - (compact ? 12 : 30), 'SCORE', 'right');
      this.digits(rx, rowY + (compact ? 7 : 12), fmtScore(f.score), compact ? 24 : l.numberFont, 'right', COLORS.text);
      if (!compact && f.phase === 'playing') {
        const mult = Math.min(f.streak, STREAK_CAP);
        ctx.font = `700 ${l.labelFont}px ${SANS}`;
        ctx.textAlign = 'right';
        ctx.fillStyle = f.streak > 0 ? COLORS.edge : COLORS.faint;
        ctx.fillText(f.streak > 0 ? `STREAK ${f.streak} · ×${mult}${mult === STREAK_CAP ? ' MAX' : ''}` : 'STREAK —', rx, rowY + 52);
      }
    }

    const cy = compact ? l.top.h * 0.64 : l.top.h / 2;
    const st = this.stamp;
    const age = st ? f.fieldT - st.at : Infinity;
    if (st && age >= 0 && age < STAMP_MS && f.phase !== 'results') {
      this.drawStamp(st, age, l.w / 2, cy);
    } else if (f.phase === 'attract' && !compact) {
      const plateH = Math.round(l.stampFont * 0.92);
      this.drawNameplate(l.w / 2, cy - 12, plateH);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `600 16px ${SANS}`;
      ctx.fillStyle = COLORS.dim;
      ctx.fillText("Don't bite on the fake. Slam the gate on the real rush.", l.w / 2, cy - 12 + plateH / 2 + 18);
    } else if (f.phase === 'playing' && f.streak > 1) {
      ctx.textAlign = 'center';
      ctx.font = `800 ${Math.round(l.stampFont * 0.6)}px ${COND}`;
      ctx.fillStyle = 'rgba(65,212,226,0.55)';
      ctx.fillText(`STREAK ${f.streak}`, l.w / 2, cy);
    } else if (f.phase === 'results') {
      ctx.textAlign = 'center';
      ctx.font = `800 ${Math.round(l.stampFont * 0.8)}px ${COND}`;
      ctx.fillStyle = COLORS.text;
      ctx.fillText("TIME'S UP", l.w / 2, cy);
    }
  }

  private drawNameplate(cx: number, cy: number, h: number): void {
    const ctx = this.ctx;
    const size = Math.round(h * 0.7);
    ctx.save();
    ctx.font = `800 ${size}px ${COND}`;
    ctx.letterSpacing = `${Math.round(size * 0.16)}px`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const tw = ctx.measureText('LOCKRAIL').width;
    const w = Math.min(this.layout.w - 24, tw + h * 1.3);
    const x = cx - w / 2;
    const y = cy - h / 2;
    const body = ctx.createLinearGradient(0, y, 0, y + h);
    body.addColorStop(0, '#15191e');
    body.addColorStop(1, '#050607');
    rr(ctx, x, y, w, h, h * 0.16);
    ctx.fillStyle = body;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = COLORS.brass;
    ctx.stroke();
    rr(ctx, x + 6, y + 6, w - 12, h - 12, h * 0.1);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(199,156,85,0.45)';
    ctx.stroke();
    const sr = Math.max(2.5, h * 0.055);
    for (const [sx, sy, a] of [[x + h * 0.26, cy, 0.6], [x + w - h * 0.26, cy, 2.1]] as const) screw(ctx, sx, sy, sr, a);
    const tx = cx + Math.round(size * 0.08);
    ctx.fillStyle = 'rgba(0,0,0,0.85)';
    ctx.fillText('LOCKRAIL', tx, cy + 3);
    const face = ctx.createLinearGradient(0, cy - size / 2, 0, cy + size / 2);
    face.addColorStop(0, COLORS.brassHi);
    face.addColorStop(0.55, COLORS.brass);
    face.addColorStop(1, COLORS.brassLo);
    ctx.fillStyle = face;
    ctx.fillText('LOCKRAIL', tx, cy);
    ctx.restore();
  }

  private drawStamp(st: Stamp, age: number, cx: number, cy: number): void {
    const ctx = this.ctx;
    const l = this.layout;
    const text = STAMP_TEXT[st.kind];
    const good = st.kind === 'stopped' || st.kind === 'spare-save';
    const punch = this.reducedMotion ? 1 : 1 + 0.22 * (1 - easeOut(age / 140));
    const fade = age > STAMP_MS - 220 ? clamp01((STAMP_MS - age) / 220) : 1;
    const size = l.stampFont;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.reducedMotion ? 0 : -0.025);
    ctx.scale(punch, punch);
    ctx.globalAlpha = fade;
    ctx.font = `800 ${size}px ${COND}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const tw = Math.min(ctx.measureText(text).width, l.w - 40);
    const pw = tw + size * 0.7;
    const ph = size * 1.12;
    rr(ctx, -pw / 2, -ph / 2, pw, ph, 8);
    const accent = st.kind === 'breached' ? COLORS.breach : good ? COLORS.edge : COLORS.lure;
    if (good) {
      ctx.fillStyle = COLORS.ivory;
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = accent;
      ctx.stroke();
      ctx.fillStyle = '#0b1115';
    } else {
      ctx.fillStyle = 'rgba(10,12,14,0.92)';
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.setLineDash(st.kind === 'breached' ? [] : [size * 0.3, size * 0.14]);
      ctx.strokeStyle = accent;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = accent;
    }
    ctx.fillText(text, 0, size * 0.04, l.w - 40);
    ctx.restore();
    const sub = good ? `+${st.points}${st.kind === 'stopped' ? `  ·  STREAK ${st.streak}` : '  ·  STREAK RESET'}` : st.lostStreak ? 'STREAK RESET' : '';
    if (sub && !l.compact) {
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.font = `700 ${l.labelFont + 2}px ${SANS}`;
      ctx.textAlign = 'center';
      ctx.fillStyle = good ? COLORS.edge : COLORS.dim;
      ctx.fillText(sub, cx, cy + size * 0.56 + 14);
      ctx.restore();
    }
  }

  private chip(x: number, y: number, text: string): void {
    const ctx = this.ctx;
    const compact = this.layout.compact;
    ctx.font = `800 ${compact ? 12 : 15}px ${SANS}`;
    const w = ctx.measureText(text).width + (compact ? 30 : 38);
    const h = compact ? 24 : 32;
    rr(ctx, x, y, w, h, h / 2);
    ctx.fillStyle = 'rgba(242,169,59,0.14)';
    ctx.fill();
    ctx.strokeStyle = COLORS.lure;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = COLORS.lure;
    ctx.beginPath();
    ctx.arc(x + h / 2, y + h / 2, compact ? 4 : 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + h / 2 + (compact ? 9 : 11), y + h / 2 + 1);
  }

  private label(x: number, y: number, text: string, align: CanvasTextAlign): void {
    const ctx = this.ctx;
    ctx.font = `700 ${this.layout.labelFont - 2}px ${SANS}`;
    ctx.fillStyle = COLORS.dim;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y);
  }

  private digits(x: number, y: number, text: string, size: number, align: 'left' | 'right', color: string): void {
    const ctx = this.ctx;
    ctx.font = `800 ${size}px ${COND}`;
    ctx.fillStyle = color;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    const cell = ctx.measureText('0').width * 1.02;
    const narrow = (ch: string) => (ch === ',' || ch === ':' ? cell * 0.45 : cell);
    const total = [...text].reduce((a, ch) => a + narrow(ch), 0);
    let cx = align === 'left' ? x : x - total;
    for (const ch of text) {
      const w = narrow(ch);
      ctx.fillText(ch, cx + w / 2, y);
      cx += w;
    }
  }

  private drawButtons(f: Frame): void {
    const ctx = this.ctx;
    const l = this.layout;
    const now = f.fieldT;
    const labels: Record<Call, [string, string]> = { L: ['LEFT', '1'], B: ['BOTH', '3'], R: ['RIGHT', '2'] };
    for (const key of ['L', 'B', 'R'] as const) {
      const r = l.buttons[key];
      const press = this.presses[key];
      const pk = f.phase === 'results' ? 0 : 1 - clamp01((now - press.at) / 180);
      const spareOff = key === 'B' && (f.phase !== 'playing' || f.spare !== 'ready');
      rr(ctx, r.x, r.y, r.w, r.h, 14);
      const g = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
      g.addColorStop(0, pk > 0 ? '#2c353d' : '#232a31');
      g.addColorStop(1, pk > 0 ? '#1a2026' : '#14191d');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = spareOff ? '#30383f' : key === 'B' ? COLORS.brassLo : COLORS.brass;
      ctx.stroke();
      if (pk > 0) {
        ctx.save();
        ctx.globalAlpha = pk;
        ctx.lineWidth = 4;
        ctx.strokeStyle = press.ghost ? COLORS.lure : COLORS.ivory;
        rr(ctx, r.x - 3, r.y - 3, r.w + 6, r.h + 6, 16);
        ctx.stroke();
        ctx.restore();
      }
      const kc = Math.min(r.h * 0.5, l.compact ? 30 : 40);
      const inner = r.w > 150;
      const kx = inner ? r.x + 18 : r.x + r.w / 2 - kc / 2;
      const ky = inner ? r.y + (r.h - kc) / 2 : r.y + 10;
      rr(ctx, kx, ky, kc, kc, 7);
      ctx.fillStyle = spareOff ? '#1a1f24' : '#0b0e11';
      ctx.fill();
      ctx.strokeStyle = spareOff ? '#30383f' : COLORS.brassLo;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = spareOff ? COLORS.faint : COLORS.brassHi;
      ctx.font = `800 ${Math.round(kc * 0.62)}px ${COND}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(labels[key][1], kx + kc / 2, ky + kc / 2 + 1);
      ctx.fillStyle = spareOff ? COLORS.faint : COLORS.text;
      const fs = l.compact ? 20 : 28;
      ctx.font = `800 ${fs}px ${COND}`;
      const tx = inner ? kx + kc + 14 : r.x + r.w / 2;
      const ty = inner ? r.y + r.h / 2 - (key === 'B' ? 7 : 0) : ky + kc + fs * 0.62;
      ctx.textAlign = inner ? 'left' : 'center';
      ctx.fillText(labels[key][0], tx, ty);
      if (key === 'B') {
        const note = f.phase !== 'playing' ? 'ONE SPARE' : f.spare === 'ready' ? '1 SPARE LEFT' : f.spare === 'used' ? 'SPARE USED' : 'LOCKED';
        ctx.font = `700 ${l.compact ? 9 : 11}px ${SANS}`;
        ctx.fillStyle = f.spare === 'ready' && f.phase === 'playing' ? COLORS.brassHi : COLORS.faint;
        ctx.fillText(note, tx, inner ? ty + 20 : ty + (l.compact ? 14 : 18));
      }
      if (press.ghost && pk > 0) {
        ctx.font = `800 ${l.compact ? 10 : 12}px ${SANS}`;
        ctx.textAlign = 'center';
        ctx.fillStyle = COLORS.lure;
        ctx.fillText('DEMO PRESS', r.x + r.w / 2, r.y - 14);
      }
    }
  }

  private drawAttract(f: Frame): void {
    const ctx = this.ctx;
    const l = this.layout;
    const pulse = this.reducedMotion ? 1 : 0.55 + 0.45 * Math.sin(f.phaseAge * 0.004);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const y = l.board.y + l.board.h - (l.compact ? 40 : 44);
    ctx.font = `800 ${l.compact ? 17 : 24}px ${COND}`;
    const msg = l.compact ? 'TAP ANY BUTTON TO PLAY' : 'PRESS 1 · 2 · 3 OR TAP TO PLAY';
    const w = ctx.measureText(msg).width + 40;
    const h = l.compact ? 36 : 42;
    rr(ctx, l.w / 2 - w / 2, y - h / 2, w, h, h / 2);
    ctx.fillStyle = 'rgba(6,8,10,0.92)';
    ctx.fill();
    ctx.save();
    ctx.globalAlpha = pulse;
    ctx.strokeStyle = COLORS.ivory;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = COLORS.ivory;
    ctx.fillText(msg, l.w / 2, y + 1);
    this.drawLegend();
  }

  private drawLegend(): void {
    const ctx = this.ctx;
    const l = this.layout;
    const sp = l.spine;
    const compact = l.compact || sp.w < 150;
    const cx = compact ? l.w / 2 : sp.x + sp.w / 2;
    const y0 = compact ? l.top.h - 70 : l.board.y + l.board.h * 0.36;
    const w = compact ? Math.min(l.w - 24, 330) : Math.min(sp.w + 8, 230);
    const h = compact ? 52 : 132;
    if (!compact) {
      rr(ctx, cx - w / 2, y0, w, h, 12);
      ctx.fillStyle = 'rgba(6,8,10,0.86)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(199,156,85,0.5)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    const rows: [string, string, 'ring' | 'pack'][] = [
      ['HOLLOW RING', 'fake — let it pop', 'ring'],
      ['SOLID PACK', 'real — slam its gate once it locks', 'pack'],
    ];
    rows.forEach(([title, body, kind], i) => {
      const ry = compact ? y0 + 14 + i * 30 : y0 + 34 + i * 62;
      const ix = cx - w / 2 + (compact ? 22 : 28);
      ctx.save();
      if (kind === 'ring') {
        ctx.strokeStyle = COLORS.lure;
        ctx.lineWidth = 3;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.arc(ix, ry, compact ? 8 : 13, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        octagon(ctx, ix, ry, compact ? 22 : 30, compact ? 14 : 20, compact ? 4 : 6);
        ctx.fillStyle = COLORS.ivory;
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = COLORS.edge;
        ctx.stroke();
      }
      ctx.restore();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const tx = ix + (compact ? 20 : 26);
      if (compact) {
        ctx.font = `800 14px ${SANS}`;
        ctx.fillStyle = COLORS.text;
        ctx.fillText(title, tx, ry);
        const tw = ctx.measureText(title + ' ').width;
        ctx.font = `500 13px ${SANS}`;
        ctx.fillStyle = COLORS.dim;
        ctx.fillText(body, tx + tw, ry);
      } else {
        ctx.font = `800 14px ${SANS}`;
        ctx.fillStyle = COLORS.text;
        ctx.fillText(title, tx, ry - 10);
        ctx.font = `500 13px ${SANS}`;
        ctx.fillStyle = COLORS.dim;
        this.wrap(body, tx, ry + 9, w - (tx - (cx - w / 2)) - 10, 16);
      }
    });
  }

  private wrap(text: string, x: number, y: number, max: number, lh: number): void {
    const ctx = this.ctx;
    let line = '';
    let yy = y;
    for (const word of text.split(' ')) {
      const test = line ? `${line} ${word}` : word;
      if (ctx.measureText(test).width > max && line) {
        ctx.fillText(line, x, yy);
        line = word;
        yy += lh;
      } else line = test;
    }
    if (line) ctx.fillText(line, x, yy);
  }

  private drawResults(f: Frame): void {
    const ctx = this.ctx;
    const l = this.layout;
    const r = f.results;
    if (!r) return;
    const b = l.board;
    ctx.fillStyle = 'rgba(5,7,9,0.82)';
    rr(ctx, b.x, b.y, b.w, b.h, 16);
    ctx.fill();
    const pw = Math.min(b.w - 24, l.compact ? 360 : 620);
    const ph = Math.min(b.h - 24, l.compact ? 430 : 470);
    const px = l.w / 2 - pw / 2;
    const py = b.y + (b.h - ph) / 2;
    rr(ctx, px, py, pw, ph, 18);
    ctx.fillStyle = '#12171c';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = COLORS.brass;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${l.compact ? 13 : 15}px ${SANS}`;
    ctx.fillStyle = COLORS.dim;
    ctx.fillText('FINAL SCORE', l.w / 2, py + (l.compact ? 36 : 44));
    ctx.font = `800 ${l.compact ? 96 : 138}px ${COND}`;
    ctx.fillStyle = COLORS.ivory;
    ctx.fillText(fmtScore(r.score), l.w / 2, py + (l.compact ? 108 : 132));
    if (r.newBest) {
      const ny = py + (l.compact ? 172 : 214);
      ctx.font = `800 ${l.compact ? 18 : 22}px ${COND}`;
      const nw = ctx.measureText('NEW KIOSK BEST').width + 34;
      rr(ctx, l.w / 2 - nw / 2, ny - 17, nw, 34, 6);
      ctx.fillStyle = COLORS.edge;
      ctx.fill();
      ctx.fillStyle = '#071014';
      ctx.fillText('NEW KIOSK BEST', l.w / 2, ny + 1);
    }
    const stats: [string, string][] = [
      ['BEST STREAK', String(r.bestStreak)],
      ['STOPPED', `${r.stops}/${r.beats}`],
      ['KIOSK BEST', fmtScore(r.kioskBest.score)],
    ];
    const sy = py + (l.compact ? 232 : 290);
    stats.forEach(([k, v], i) => {
      const sx = px + (pw * (i + 0.5)) / 3;
      ctx.font = `700 ${l.compact ? 10 : 12}px ${SANS}`;
      ctx.fillStyle = COLORS.dim;
      ctx.fillText(k, sx, sy);
      ctx.font = `800 ${l.compact ? 30 : 40}px ${COND}`;
      ctx.fillStyle = COLORS.text;
      ctx.fillText(v, sx, sy + (l.compact ? 28 : 34));
    });
    const ready = f.phaseAge >= 600;
    ctx.font = `800 ${l.compact ? 17 : 22}px ${COND}`;
    ctx.fillStyle = ready ? COLORS.ivory : COLORS.faint;
    ctx.fillText(l.compact ? 'TAP TO PLAY AGAIN' : 'PRESS ANY KEY OR TAP TO PLAY AGAIN', l.w / 2, py + ph - (l.compact ? 86 : 96));
    const left = Math.max(0, IDLE_MS - f.phaseAge);
    const bw = pw - 80;
    const by = py + ph - (l.compact ? 44 : 50);
    rr(ctx, l.w / 2 - bw / 2, by, bw, 6, 3);
    ctx.fillStyle = '#232a31';
    ctx.fill();
    rr(ctx, l.w / 2 - bw / 2, by, bw * (left / IDLE_MS), 6, 3);
    ctx.fillStyle = COLORS.brass;
    ctx.fill();
    ctx.font = `600 ${l.compact ? 11 : 13}px ${SANS}`;
    ctx.fillStyle = COLORS.dim;
    ctx.fillText(`Back to demo in ${Math.ceil(left / 1000)}`, l.w / 2, by + 22);
  }
}

