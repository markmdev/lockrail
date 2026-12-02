export type Sound = 'stop' | 'bait' | 'lock' | 'breach' | 'wrong' | 'spare' | 'chime' | 'slam';

interface Voice {
  nodes: AudioNode[];
  sources: AudioScheduledSourceNode[];
  done: () => void;
}

let shared: AudioContext | null = null;
let noise: AudioBuffer | null = null;

export function unlockAudio(): void {
  if (!shared) {
    shared = new AudioContext({ latencyHint: 'interactive' });
    const len = Math.floor(shared.sampleRate * 0.5);
    noise = shared.createBuffer(1, len, shared.sampleRate);
    const data = noise.getChannelData(0);
    let x = 0x2f6b1d;
    for (let i = 0; i < len; i++) {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      data[i] = ((x >>> 0) / 4294967296) * 2 - 1;
    }
  }
  if (shared.state === 'suspended') void shared.resume();
}

export function audioState(): string {
  return shared ? shared.state : 'locked';
}

export class AudioBus {
  private readonly live = new Set<Voice>();
  private master: GainNode | null = null;
  private disposed = false;

  get liveVoices(): number {
    return this.live.size;
  }

  play(sound: Sound): void {
    const ctx = shared;
    if (this.disposed || !ctx || ctx.state !== 'running' || !noise) return;
    if (!this.master) {
      this.master = ctx.createGain();
      this.master.gain.value = 0.55;
      this.master.connect(ctx.destination);
    }
    const voice = this.build(ctx, sound);
    this.live.add(voice);
  }

  silence(): void {
    for (const v of [...this.live]) {
      for (const s of v.sources) {
        s.onended = null;
        s.stop();
      }
      v.done();
    }
  }

  dispose(): void {
    this.silence();
    this.disposed = true;
    this.master?.disconnect();
    this.master = null;
  }

  private build(ctx: AudioContext, sound: Sound): Voice {
    const t = ctx.currentTime + 0.002;
    const nodes: AudioNode[] = [];
    const sources: AudioScheduledSourceNode[] = [];
    const out = ctx.createGain();
    out.connect(this.master!);
    nodes.push(out);
    const osc = (type: OscillatorType, f0: number, f1: number, dur: number, peak: number, at = 0) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(f0, t + at);
      o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + at + dur);
      g.gain.setValueAtTime(0.0001, t + at);
      g.gain.exponentialRampToValueAtTime(peak, t + at + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + at + dur);
      o.connect(g).connect(out);
      o.start(t + at);
      o.stop(t + at + dur + 0.02);
      nodes.push(o, g);
      sources.push(o);
    };
    const hiss = (type: BiquadFilterType, freq: number, q: number, dur: number, peak: number, at = 0) => {
      const s = ctx.createBufferSource();
      s.buffer = noise;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.setValueAtTime(peak, t + at);
      g.gain.exponentialRampToValueAtTime(0.0001, t + at + dur);
      s.connect(f).connect(g).connect(out);
      s.start(t + at);
      s.stop(t + at + dur + 0.02);
      nodes.push(s, f, g);
      sources.push(s);
    };
    switch (sound) {
      case 'stop':
        osc('sine', 120, 42, 0.24, 0.95);
        osc('triangle', 240, 80, 0.07, 0.35);
        hiss('lowpass', 900, 0.8, 0.09, 0.55);
        break;
      case 'slam':
        hiss('bandpass', 1_400, 1.2, 0.05, 0.4);
        break;
      case 'bait':
        hiss('highpass', 3_200, 0.7, 0.018, 0.5);
        osc('square', 1_900, 1_600, 0.012, 0.12);
        break;
      case 'lock':
        osc('triangle', 1_480, 1_420, 0.03, 0.32);
        osc('sine', 2_960, 2_900, 0.015, 0.12, 0.012);
        break;
      case 'breach':
        osc('sawtooth', 78, 52, 0.26, 0.28);
        hiss('lowpass', 420, 0.7, 0.22, 0.3);
        break;
      case 'wrong':
        osc('square', 160, 110, 0.09, 0.18);
        hiss('bandpass', 700, 2, 0.06, 0.3);
        break;
      case 'spare':
        osc('sine', 98, 50, 0.2, 0.7);
        osc('sine', 104, 52, 0.2, 0.5, 0.03);
        break;
      case 'chime':
        osc('sine', 660, 660, 1.1, 0.28);
        osc('sine', 990, 990, 0.9, 0.16, 0.09);
        osc('sine', 1_320, 1_320, 0.8, 0.1, 0.18);
        break;
    }
    let pending = sources.length;
    const voice: Voice = {
      nodes,
      sources,
      done: () => {
        if (!this.live.delete(voice)) return;
        for (const n of nodes) n.disconnect();
      },
    };
    for (const s of sources) {
      s.onended = () => {
        pending -= 1;
        if (pending === 0) voice.done();
      };
    }
    return voice;
  }
}
