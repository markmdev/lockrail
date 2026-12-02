import { Booth, type BoothEvent } from '../core/booth.ts';
import { RUN_MS } from '../core/rules.ts';
import type { Call, Press } from '../core/types.ts';
import { SHIPPED_DIRECTOR } from '../director/shipped.ts';
import { AudioBus, audioState, unlockAudio, type Sound } from './audio.ts';
import { hitButton, hitChute } from './layout.ts';
import { Stage, type Frame } from './render.ts';
import type { KioskStore } from './store.ts';

export interface MountOptions {
  speed: number;
  seed: number | null;
  store: KioskStore;
  motion: MediaQueryList;
}

export interface Mount {
  dispose(): void;
  snapshot(): Record<string, unknown>;
}

const KEYS: Record<string, Press> = {
  Digit1: 'L',
  Numpad1: 'L',
  ArrowLeft: 'L',
  Digit2: 'R',
  Numpad2: 'R',
  ArrowRight: 'R',
  Digit3: 'B',
  Numpad3: 'B',
  ArrowDown: 'B',
  Space: 'start',
  Enter: 'start',
  NumpadEnter: 'start',
};

const OUTCOME_SOUND: Record<string, Sound> = {
  stopped: 'stop',
  'spare-save': 'spare',
  'bit-fake': 'bait',
  'too-early': 'bait',
  'wrong-gate': 'wrong',
  breached: 'breach',
};

function randomSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0]!;
}

let mountCounter = 0;

export function mountBooth(canvas: HTMLCanvasElement, opts: MountOptions): Mount {
  const id = ++mountCounter;
  const t0 = performance.now();
  const clock = () => (performance.now() - t0) * opts.speed;
  const booth = new Booth({ director: SHIPPED_DIRECTOR, nextSeed: () => opts.seed ?? randomSeed(), store: opts.store }, clock());
  const stage = new Stage(canvas);
  const audio = new AudioBus();
  let raf = 0;
  let frames = 0;
  let firstFrameAt: number | null = null;
  const pendingFeedback: number[] = [];
  const feedbackMs: number[] = [];
  const transitions: { at: number; to: string; reason: string; wall: number }[] = [];

  const fieldTime = (t: number) => (booth.phase === 'attract' ? booth.demoTime(t) : booth.runTime(t));

  const handle = (events: BoothEvent[]) => {
    for (const e of events) {
      if (e.type === 'phase') {
        transitions.push({ at: e.at, to: e.to, reason: e.reason, wall: performance.now() });
        if (transitions.length > 400) transitions.splice(0, transitions.length - 400);
        if (e.to !== 'results') {
          audio.silence();
          stage.reset(e.session, 0);
        } else audio.play('chime');
        continue;
      }
      const schedule = e.demo ? booth.demo.schedule : booth.run?.schedule;
      if (!schedule) continue;
      if (e.type === 'outcome') {
        if (e.demo && e.outcome.call) stage.pressed(e.outcome.call, e.at, true);
        stage.outcome(e.outcome, e.gates, schedule);
        if (!e.demo) {
          if (e.outcome.call) audio.play('slam');
          audio.play(OUTCOME_SOUND[e.outcome.kind]!);
        }
      } else if (e.type === 'lock' && !e.demo) audio.play('lock');
    }
  };

  const input = (press: Press, eventStamp: number) => {
    unlockAudio();
    const t = clock();
    const before = booth.phase;
    handle(booth.press(press, t));
    if (before === 'playing' && booth.phase === 'playing' && press !== 'start') {
      stage.pressed(press as Call, fieldTime(t), false);
      pendingFeedback.push(eventStamp);
    }
  };

  const onKey = (e: KeyboardEvent) => {
    const press = KEYS[e.code];
    if (!press) return;
    e.preventDefault();
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    input(press, e.timeStamp);
  };

  const onPointer = (e: PointerEvent) => {
    if (!e.isPrimary && e.pointerType === 'mouse') return;
    e.preventDefault();
    const l = stage.layout;
    if (booth.phase !== 'playing') {
      input('start', e.timeStamp);
      return;
    }
    const call = hitButton(l, e.clientX, e.clientY) ?? hitChute(l, e.clientX, e.clientY);
    if (call) input(call, e.timeStamp);
  };

  const onContext = (e: Event) => e.preventDefault();

  const onResize = () => {
    stage.resize(window.innerWidth, window.innerHeight, Math.min(2, window.devicePixelRatio || 1));
  };

  const onMotion = () => {
    stage.reducedMotion = opts.motion.matches;
  };

  const frame = (): Frame => {
    const t = clock();
    const field = booth.phase === 'attract' ? booth.demo : booth.run;
    return {
      phase: booth.phase,
      session: booth.session,
      fieldT: fieldTime(t),
      phaseAge: t - booth.phaseAt,
      schedule: field?.schedule ?? null,
      outcomes: field?.outcomes ?? [],
      score: booth.run?.score ?? 0,
      streak: booth.run?.streak ?? 0,
      spare: booth.run?.spare ?? 'locked',
      timeLeftMs: booth.phase === 'playing' ? RUN_MS - booth.runTime(t) : 0,
      results: booth.results,
      best: booth.best,
    };
  };

  const loop = () => {
    handle(booth.tick(clock()));
    stage.draw(frame());
    frames += 1;
    const painted = performance.now();
    if (firstFrameAt === null) firstFrameAt = painted;
    while (pendingFeedback.length) {
      feedbackMs.push(painted - pendingFeedback.shift()!);
      if (feedbackMs.length > 500) feedbackMs.shift();
    }
    raf = requestAnimationFrame(loop);
  };

  onResize();
  onMotion();
  window.addEventListener('keydown', onKey);
  window.addEventListener('resize', onResize);
  canvas.addEventListener('pointerdown', onPointer);
  canvas.addEventListener('contextmenu', onContext);
  opts.motion.addEventListener('change', onMotion);
  raf = requestAnimationFrame(loop);

  return {
    dispose() {
      handle(booth.hide(clock()));
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      canvas.removeEventListener('pointerdown', onPointer);
      canvas.removeEventListener('contextmenu', onContext);
      opts.motion.removeEventListener('change', onMotion);
      audio.dispose();
      stage.particles.clear();
    },
    snapshot() {
      const t = clock();
      const run = booth.run;
      const fieldT = fieldTime(t);
      const field = booth.phase === 'attract' ? booth.demo : run;
      const beat = field?.activeBeat(fieldT) ?? null;
      const outcome = beat ? field!.outcomes[beat.index] : null;
      return {
        mount: id,
        speed: opts.speed,
        phase: booth.phase,
        session: booth.session,
        boothT: t,
        phaseAt: booth.phaseAt,
        runStart: booth.runStart,
        lastInputAt: booth.lastInputAt,
        fieldT,
        score: run?.score ?? 0,
        streak: run?.streak ?? 0,
        spare: run?.spare ?? 'locked',
        seed: run?.schedule.seed ?? null,
        beats: field?.schedule.beats.length ?? 0,
        resolved: field?.outcomes.filter(Boolean).length ?? 0,
        outcomes: run?.outcomes.map((o) => o?.kind ?? null) ?? [],
        beat: beat && {
          index: beat.index,
          template: beat.template,
          commitSide: beat.commit.side,
          decoySide: beat.decoy?.side ?? null,
          appear: beat.commit.appear,
          lock: beat.commit.lock,
          gate: beat.commit.gate,
          decoyHollow: beat.decoy ? fieldT >= beat.decoy.hollow && fieldT < beat.decoy.burst : false,
          locked: fieldT >= beat.commit.lock,
          outcome: outcome?.kind ?? null,
        },
        stamp: stage.stampKind,
        results: booth.results,
        best: booth.best,
        storeWrites: opts.store.writes,
        liveVoices: audio.liveVoices,
        audio: audioState(),
        particles: stage.particles.list.length,
        staleParticles: stage.particles.staleCount(booth.session),
        frames,
        firstFrameAt,
        feedbackMs: feedbackMs.slice(),
        transitions: transitions.slice(-40),
        reducedMotion: stage.reducedMotion,
        buttons: stage.layout.buttons,
      };
    },
  };
}
