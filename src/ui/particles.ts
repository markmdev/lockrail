export type ParticleKind = 'chip' | 'spark' | 'dust';

export interface Particle {
  kind: ParticleKind;
  session: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vr: number;
  size: number;
  life: number;
  max: number;
  color: string;
}

const CAP = 360;
const GRAVITY = 0.0016;

export class Particles {
  readonly list: Particle[] = [];

  burst(session: number, x: number, y: number, kind: ParticleKind, count: number, spec: { angle: number; spread: number; speed: number; life: number; size: number; colors: readonly string[] }, rand: () => number): void {
    for (let i = 0; i < count && this.list.length < CAP; i++) {
      const a = spec.angle + (rand() - 0.5) * spec.spread;
      const v = spec.speed * (0.45 + rand() * 0.75);
      this.list.push({
        kind,
        session,
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        rot: rand() * Math.PI * 2,
        vr: (rand() - 0.5) * 0.03,
        size: spec.size * (0.6 + rand() * 0.8),
        life: 0,
        max: spec.life * (0.7 + rand() * 0.5),
        color: spec.colors[Math.floor(rand() * spec.colors.length)]!,
      });
    }
  }

  step(dt: number): void {
    if (dt <= 0) return;
    let w = 0;
    for (const p of this.list) {
      p.life += dt;
      if (p.life >= p.max) continue;
      p.vy += (p.kind === 'dust' ? GRAVITY * 0.15 : GRAVITY) * dt;
      p.vx *= p.kind === 'dust' ? 0.985 : 0.995;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      this.list[w++] = p;
    }
    this.list.length = w;
  }

  clear(): void {
    this.list.length = 0;
  }

  staleCount(session: number): number {
    return this.list.filter((p) => p.session !== session).length;
  }
}
