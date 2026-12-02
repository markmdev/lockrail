import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, statfsSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHIPPED_DIRECTOR } from '../src/director/shipped.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const has = (name) => argv.includes(`--${name}`);
const OUT = opt('out', join(ROOT, '.proof'));
const CYCLES = Number(opt('cycles', '100'));
const SPEED = Number(opt('speed', '20'));
const PW = process.env.PLAYWRIGHT_MODULE ?? join(homedir(), '.cache/page-pictures/packages/node_modules/playwright/index.mjs');
const { chromium } = await import(PW);
mkdirSync(OUT, { recursive: true });

const results = { startedAt: new Date().toISOString(), checks: [], metrics: {}, screenshots: [], notes: [] };
const check = (name, pass, detail = '') => {
  results.checks.push({ name, pass: Boolean(pass), detail: String(detail) });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (xs, p) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))];
};
const frameStats = (iv) => ({
  frames: iv.length,
  p50: +(q(iv, 0.5) ?? 0).toFixed(2),
  p95: +(q(iv, 0.95) ?? 0).toFixed(2),
  over33: iv.length ? +((iv.filter((x) => x > 33.3).length / iv.length) * 100).toFixed(3) : 0,
});

function dirSize(path) {
  const info = statSync(path);
  if (!info.isDirectory()) return info.size;
  return readdirSync(path).reduce((sum, f) => sum + dirSize(join(path, f)), 0);
}

function treeHash(dir) {
  const h = createHash('sha256');
  const walk = (d) => {
    for (const f of readdirSync(d).sort()) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else h.update(relative(ROOT, p)).update(readFileSync(p));
    }
  };
  walk(dir);
  return h.digest('hex');
}

function freeGiB() {
  const s = statfsSync(ROOT);
  return (s.bavail * s.bsize) / 2 ** 30;
}

async function startServer(dir) {
  const child = spawn(process.execPath, [join(ROOT, 'serve.mjs'), '--port', '0', ...(dir ? ['--dir', dir] : [])], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  const url = await new Promise((resolve, reject) => {
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d;
      const m = buf.match(/http:\/\/127\.0\.0\.1:\d+\//);
      if (m) resolve(m[0]);
    });
    child.once('exit', (code) => reject(new Error(`server exited ${code}`)));
    setTimeout(() => reject(new Error('server did not start')), 5_000);
  });
  return {
    url,
    stop: () =>
      new Promise((resolve) => {
        child.once('exit', (code, signal) => resolve({ code, signal }));
        child.kill('SIGTERM');
      }),
  };
}

function guard(page, origin, bag) {
  page.on('console', (m) => {
    if (m.type() === 'error') bag.consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => bag.pageErrors.push(e.message));
  page.on('request', (r) => {
    const u = r.url();
    bag.requests += 1;
    if (!u.startsWith(origin) && !u.startsWith('data:')) bag.external.push(u);
  });
}

const INSTRUMENT = () => {
  const reg = new WeakMap();
  const byType = {};
  let listeners = 0;
  const keyOf = (type, opts) => `${type}|${typeof opts === 'boolean' ? opts : Boolean(opts && opts.capture)}`;
  const add = EventTarget.prototype.addEventListener;
  const rem = EventTarget.prototype.removeEventListener;
  EventTarget.prototype.addEventListener = function (type, fn, opts) {
    if (fn) {
      let m = reg.get(this);
      if (!m) reg.set(this, (m = new Map()));
      let s = m.get(fn);
      if (!s) m.set(fn, (s = new Set()));
      const k = keyOf(type, opts);
      if (!s.has(k)) {
        s.add(k);
        listeners += 1;
        byType[type] = (byType[type] ?? 0) + 1;
      }
    }
    return add.call(this, type, fn, opts);
  };
  EventTarget.prototype.removeEventListener = function (type, fn, opts) {
    const s = reg.get(this)?.get(fn);
    const k = keyOf(type, opts);
    if (s?.has(k)) {
      s.delete(k);
      listeners -= 1;
      byType[type] -= 1;
    }
    return rem.call(this, type, fn, opts);
  };
  const raf = window.requestAnimationFrame.bind(window);
  const caf = window.cancelAnimationFrame.bind(window);
  const st = window.setTimeout.bind(window);
  const ct = window.clearTimeout.bind(window);
  const si = window.setInterval.bind(window);
  const ci = window.clearInterval.bind(window);
  const rafs = new Set();
  const timeouts = new Set();
  const intervals = new Set();
  window.requestAnimationFrame = (cb) => {
    const id = raf((t) => {
      rafs.delete(id);
      cb(t);
    });
    rafs.add(id);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    rafs.delete(id);
    caf(id);
  };
  window.setTimeout = (fn, ms, ...a) => {
    const id = st(() => {
      timeouts.delete(id);
      if (typeof fn === 'function') fn(...a);
    }, ms);
    timeouts.add(id);
    return id;
  };
  window.clearTimeout = (id) => {
    timeouts.delete(id);
    ct(id);
  };
  window.setInterval = (fn, ms, ...a) => {
    const id = si(fn, ms, ...a);
    intervals.add(id);
    return id;
  };
  window.clearInterval = (id) => {
    intervals.delete(id);
    ci(id);
  };
  const frames = { on: false, block: 'none', prev: 0, data: {} };
  const sample = (t) => {
    if (frames.on) {
      if (frames.prev) (frames.data[frames.block] ??= []).push(t - frames.prev);
      frames.prev = t;
    } else frames.prev = 0;
    raf(sample);
  };
  raf(sample);
  window.__harness = {
    raf,
    frames,
    counts: () => ({ listeners, byType: { ...byType }, timeouts: timeouts.size, intervals: intervals.size, rafs: rafs.size }),
  };
};

const SET_HIDDEN = (hidden) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event('visibilitychange'));
};

const AUTOPILOT = ({ hideEvery, pauseAt, blocks }) => {
  const H = window.__harness;
  const code = { L: 'Digit1', R: 'Digit2', B: 'Digit3' };
  const key = (c) => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: c, key: c.slice(-1), bubbles: true, cancelable: true }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: c, key: c.slice(-1), bubbles: true }));
  };
  const setHidden = (hidden) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const st = { cycles: 0, paused: false, lastPhase: 'attract', done: new Set(), started: false, hid: false, scores: [], kinds: {}, presses: 0, hides: 0, reasons: {}, errors: 0 };
  window.__auto = st;
  st.resume = () => {
    st.paused = false;
    H.raf(step);
  };
  const blockFor = (n) => blocks.find((b) => n >= b.from && n <= b.to)?.name ?? 'none';
  function step() {
    if (st.paused) return;
    const s = window.__lockrail.snapshot();
    if (!s) {
      H.raf(step);
      return;
    }
    if (s.phase !== st.lastPhase) {
      if (st.lastPhase === 'playing' && s.phase === 'results') {
        st.scores.push(s.results.score);
        for (const k of s.outcomes) st.kinds[k ?? 'none'] = (st.kinds[k ?? 'none'] ?? 0) + 1;
      }
      if (s.phase === 'attract') {
        const reason = s.transitions.at(-1)?.reason ?? 'remount';
        st.reasons[reason] = (st.reasons[reason] ?? 0) + 1;
        st.cycles += 1;
        st.started = false;
        st.hid = false;
        H.frames.block = blockFor(st.cycles + 1);
        if (pauseAt.includes(st.cycles)) {
          st.lastPhase = s.phase;
          st.paused = true;
          return;
        }
      }
      if (s.phase === 'playing') st.done = new Set();
      st.lastPhase = s.phase;
    }
    if (s.phase === 'attract' && !st.started && s.fieldT > 600) {
      st.started = true;
      key('Digit1');
    } else if (s.phase === 'playing') {
      if (hideEvery && (st.cycles + 1) % hideEvery === 0 && !st.hid && s.fieldT > 20_000) {
        st.hid = true;
        st.hides += 1;
        setHidden(true);
        setHidden(false);
      } else if (s.beat && !s.beat.outcome && !st.done.has(s.beat.index)) {
        const b = s.beat;
        const mode = (b.index * 7 + st.cycles) % 8;
        const other = b.commitSide === 'L' ? 'R' : 'L';
        let call = null;
        if (mode <= 4 && b.locked) call = b.commitSide;
        else if (mode === 5 && !b.locked && s.fieldT > b.appear + 50) call = b.decoySide ?? b.commitSide;
        else if (mode === 6 && b.locked) call = other;
        else if (mode === 7 && b.locked) call = s.spare === 'ready' ? 'B' : b.commitSide;
        if (call) {
          st.done.add(b.index);
          st.presses += 1;
          key(code[call]);
        }
      }
    }
    H.raf(step);
  }
  H.frames.block = blockFor(1);
  H.frames.on = true;
  H.raf(step);
};

async function snap(page) {
  return page.evaluate(() => window.__lockrail?.snapshot() ?? null);
}

async function waitFor(page, pred, timeout = 20_000, every = 8) {
  const t0 = Date.now();
  for (;;) {
    const s = await snap(page);
    if (s && pred(s)) return s;
    if (Date.now() - t0 > timeout) throw new Error(`timed out waiting (${pred.toString().slice(0, 80)})`);
    await sleep(every);
  }
}

async function shot(page, name) {
  const path = join(OUT, name);
  await page.screenshot({ path });
  results.screenshots.push(name);
  return path;
}

async function matchedState(page, cdp) {
  await sleep(250);
  for (let i = 0; i < 3; i++) await cdp.send('HeapProfiler.collectGarbage');
  const heap = await cdp.send('Runtime.getHeapUsage');
  const s = await snap(page);
  const counts = await page.evaluate(() => window.__harness.counts());
  return { usedHeap: heap.usedSize, counts, liveVoices: s.liveVoices, staleParticles: s.staleParticles, phase: s.phase, mount: s.mount };
}

function leakProblems(a, b, heapLimit = 2 * 2 ** 20) {
  const p = [];
  if (b.counts.listeners > a.counts.listeners) p.push(`listeners ${a.counts.listeners}→${b.counts.listeners} ${JSON.stringify(b.counts.byType)}`);
  if (b.counts.timeouts > a.counts.timeouts) p.push(`timeouts ${a.counts.timeouts}→${b.counts.timeouts}`);
  if (b.counts.intervals > a.counts.intervals) p.push(`intervals ${a.counts.intervals}→${b.counts.intervals}`);
  if (b.counts.rafs > a.counts.rafs) p.push(`animation frames ${a.counts.rafs}→${b.counts.rafs}`);
  if (b.liveVoices > 0) p.push(`${b.liveVoices} audio voices alive in Attract`);
  if (b.staleParticles > 0) p.push(`${b.staleParticles} particles from an earlier session`);
  if (b.usedHeap - a.usedHeap > heapLimit) p.push(`heap +${((b.usedHeap - a.usedHeap) / 2 ** 20).toFixed(2)} MiB`);
  return p;
}

function pickSeed() {
  for (let seed = 1; seed < 5_000; seed++) {
    const b = SHIPPED_DIRECTOR.schedule(seed).beats;
    if (b[1].template === 'feint-cross' && b[2].decoy && b[2].decoy.side !== b[2].commit.side && b[5].decoy) return seed;
  }
  throw new Error('no demo seed');
}

async function playRealtime(page, input, plan) {
  const done = new Set();
  let s = await snap(page);
  while (s && s.phase === 'playing') {
    const b = s.beat;
    if (b && !b.outcome && !done.has(b.index)) {
      const act = plan(b, s);
      if (act?.shot && !act.shotTaken) {
        act.shotTaken = true;
        await shot(page, act.shot);
      }
      if (act?.call) {
        done.add(b.index);
        await input(act.call);
        if (act.after) {
          await sleep(act.after.delay);
          await shot(page, act.after.name);
        }
      } else if (act?.skip) done.add(b.index);
    }
    await sleep(6);
    s = await snap(page);
  }
  return s;
}

const transitionGap = (list, fromTo, toTo) => {
  const a = [...list].reverse().find((t) => t.to === fromTo);
  const b = [...list].reverse().find((t) => t.to === toTo);
  return a && b ? b.wall - a.wall : null;
};

async function desktopRealtime(url, seed) {
  const bag = { consoleErrors: [], pageErrors: [], external: [], requests: 0 };
  const profile = mkdtempSync(join(tmpdir(), 'lockrail-kiosk-'));
  let ctx = await chromium.launchPersistentContext(profile, { headless: true, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await ctx.addInitScript(INSTRUMENT);
  let page = ctx.pages()[0] ?? (await ctx.newPage());
  guard(page, url, bag);
  const t0 = Date.now();
  await page.goto(`${url}?seed=${seed}`, { waitUntil: 'commit' });
  const first = await waitFor(page, (s) => s.frames > 0 && s.phase === 'attract', 5_000, 5);
  const navToVisible = await page.evaluate(() => window.__lockrail.snapshot().firstFrameAt);
  check('desktop: Attract visible within 1 s', navToVisible < 1_000 && first.phase === 'attract', `first frame ${navToVisible.toFixed(0)} ms after navigation start (wall ${Date.now() - t0} ms incl. tooling)`);
  results.metrics.desktopAttractMs = +navToVisible.toFixed(1);
  const attract = await waitFor(page, (s) => s.fieldT >= 1_000, 8_000, 4);
  await shot(page, '01-attract-desktop.png');
  check('Attract is silent and has not touched audio', attract.audio === 'locked' && attract.liveVoices === 0, `audio ${attract.audio}`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('desktop: no horizontal overflow', overflow <= 0, `${overflow}px`);

  await page.keyboard.down('Digit1');
  for (let i = 0; i < 15; i++) {
    await sleep(50);
    await page.keyboard.down('Digit1');
  }
  await page.keyboard.up('Digit1');
  const held = await snap(page);
  check('held key starts exactly one run and its auto-repeats are not calls', held.phase === 'playing' && held.transitions.filter((t) => t.to === 'playing').length === 1 && held.outcomes.every((o) => o === null), `phase ${held.phase}, outcomes ${held.outcomes.filter(Boolean).length}`);
  check('audio unlocks on the first keypress', ['running', 'suspended'].includes(held.audio), held.audio);

  await page.evaluate(() => {
    window.__harness.frames.block = 'realtime-desktop';
    window.__harness.frames.on = true;
  });
  const keyOf = { L: 'Digit1', R: 'Digit2', B: 'Digit3' };
  let stoppedShot = false;
  let lureShot = false;
  const end = await playRealtime(page, (c) => page.keyboard.press(keyOf[c]), (b, s) => {
    if (b.index === 1 && b.decoySide && s.beat.decoyHollow) return { call: b.decoySide, after: { delay: 90, name: '04-bit-fake-desktop.png' } };
    if (b.index === 1) return null;
    if (!lureShot && b.index >= 2 && b.decoySide && s.beat.decoyHollow && s.fieldT > b.appear + 280) {
      lureShot = true;
      return { shot: '02-lure-desktop.png' };
    }
    if (b.index === 9) return s.fieldT > b.gate ? { skip: true } : null;
    if (!b.locked || s.fieldT < b.lock + 140) return null;
    if (b.index === 8 && s.spare === 'ready') return { call: 'B' };
    if (!stoppedShot && b.index >= 4) {
      stoppedShot = true;
      return { call: b.commitSide, after: { delay: 150, name: '03-stopped-desktop.png' } };
    }
    return { call: b.commitSide };
  });
  await page.evaluate(() => (window.__harness.frames.on = false));
  const runFrames = await page.evaluate(() => window.__harness.frames.data['realtime-desktop'] ?? []);
  results.metrics.realtimeDesktopFrames = frameStats(runFrames);
  const res = await waitFor(page, (s) => s.phase === 'results', 5_000);
  const runWall = transitionGap(res.transitions, 'playing', 'results');
  check('real-time desktop run reaches Results at 60.0 s ±0.25 s', Math.abs(runWall - 60_000) <= 250, `${(runWall / 1000).toFixed(3)} s`);
  results.metrics.realtimeRun = { seconds: +(runWall / 1000).toFixed(3), score: res.results.score, bestStreak: res.results.bestStreak, stops: res.results.stops, beats: res.results.beats, outcomes: res.outcomes };
  results.metrics.feedbackDesktop = { samples: res.feedbackMs.length, p50: +(q(res.feedbackMs, 0.5) ?? 0).toFixed(1), p95: +(q(res.feedbackMs, 0.95) ?? 0).toFixed(1), max: +Math.max(...res.feedbackMs).toFixed(1) };
  check('one Results write for a new kiosk best', res.storeWrites === 1 && res.results.newBest, `writes ${res.storeWrites}`);
  await sleep(1_400);
  await shot(page, '05-results-desktop.png');
  const back = await waitFor(page, (s) => s.phase === 'attract', 14_000, 10);
  const resultsWall = transitionGap(back.transitions, 'results', 'attract');
  check('unattended Results returns to Attract at 12.0 s ±0.25 s', Math.abs(resultsWall - 12_000) <= 250, `${(resultsWall / 1000).toFixed(3)} s`);
  results.metrics.resultsResetSeconds = +(resultsWall / 1000).toFixed(3);
  const savedBest = back.best;

  await page.keyboard.press('Digit2');
  await waitFor(page, (s) => s.phase === 'playing', 2_000);
  const idle = await waitFor(page, (s) => s.phase === 'attract', 14_000, 10);
  const idleWall = transitionGap(idle.transitions, 'playing', 'attract');
  check('walk-away mid-run returns to Attract at 12.0 s ±0.25 s without a score', Math.abs(idleWall - 12_000) <= 250 && idle.transitions.at(-1).reason === 'idle' && idle.storeWrites === 1, `${(idleWall / 1000).toFixed(3)} s, writes ${idle.storeWrites}`);
  results.metrics.idleResetSeconds = +(idleWall / 1000).toFixed(3);

  await page.keyboard.press('Space');
  const playing = await waitFor(page, (s) => s.phase === 'playing' && s.fieldT > 2_300, 5_000);
  await page.keyboard.press(playing.beat?.commitSide === 'L' ? 'Digit1' : 'Digit2');
  await page.keyboard.down('Digit2');
  await page.evaluate(SET_HIDDEN, true);
  await page.keyboard.down('Digit2');
  await page.evaluate(SET_HIDDEN, false);
  for (let i = 0; i < 6; i++) {
    await sleep(40);
    await page.keyboard.down('Digit2');
  }
  await page.keyboard.up('Digit2');
  const restored = await snap(page);
  check('background/restore mid-run shows a fresh Attract (simulated visibilitychange)', restored.phase === 'attract' && restored.mount === 2 && restored.fieldT < 1_500 && restored.storeWrites === idle.storeWrites && restored.liveVoices === 0, `mount ${restored.mount}, phase ${restored.phase}, demo t ${restored.fieldT.toFixed(0)} ms`);
  check('held key across background/restore produces no ghost start or score', restored.phase === 'attract' && restored.transitions.length === 0 && restored.storeWrites === idle.storeWrites, `transitions after restore ${restored.transitions.length}`);
  check('desktop: zero console errors and page errors', bag.consoleErrors.length + bag.pageErrors.length === 0, [...bag.consoleErrors, ...bag.pageErrors].join(' | '));
  check('desktop: zero non-loopback network requests', bag.external.length === 0, `${bag.requests} requests, external: ${bag.external.join(', ') || 'none'}`);
  await ctx.close();

  ctx = await chromium.launchPersistentContext(profile, { headless: true, viewport: { width: 1440, height: 900 } });
  page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.goto(url, { waitUntil: 'commit' });
  const relaunched = await waitFor(page, (s) => s.frames > 0, 5_000);
  check('kiosk best survives a full browser relaunch on the same origin and profile', relaunched.best.score === savedBest.score && savedBest.score > 0, `saved ${savedBest.score}, after relaunch ${relaunched.best.score}`);
  await ctx.close();
  rmSync(profile, { recursive: true, force: true });
}

async function mobileRealtime(url, seed) {
  const bag = { consoleErrors: [], pageErrors: [], external: [], requests: 0 };
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  guard(page, url, bag);
  await page.goto(`${url}?seed=${seed + 1}`, { waitUntil: 'commit' });
  const first = await waitFor(page, (s) => s.frames > 0, 5_000, 5);
  const firstAt = await page.evaluate(() => window.__lockrail.snapshot().firstFrameAt);
  check('touch 390×844: Attract visible within 1 s', firstAt < 1_000 && first.phase === 'attract', `${firstAt.toFixed(0)} ms`);
  results.metrics.mobileAttractMs = +firstAt.toFixed(1);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('touch: no horizontal overflow', overflow <= 0, `${overflow}px`);
  const btn = first.buttons;
  const tap = (c) => page.touchscreen.tap(btn[c].x + btn[c].w / 2, btn[c].y + btn[c].h / 2);
  await tap('R');
  await waitFor(page, (s) => s.phase === 'playing', 2_000);
  let shotDone = false;
  await playRealtime(page, tap, (b, s) => {
    if (!b.locked || s.fieldT < b.lock + 150) return null;
    if (!shotDone && b.index >= 3) {
      shotDone = true;
      return { call: b.commitSide, after: { delay: 70, name: '06-mobile-play.png' } };
    }
    return { call: b.commitSide };
  });
  const res = await waitFor(page, (s) => s.phase === 'results', 5_000);
  const runWall = transitionGap(res.transitions, 'playing', 'results');
  check('touch run reaches Results at 60.0 s ±0.25 s', Math.abs(runWall - 60_000) <= 250, `${(runWall / 1000).toFixed(3)} s, score ${res.results.score}`);
  results.metrics.feedbackTouch = { samples: res.feedbackMs.length, p50: +(q(res.feedbackMs, 0.5) ?? 0).toFixed(1), p95: +(q(res.feedbackMs, 0.95) ?? 0).toFixed(1) };
  const writes = res.storeWrites;
  await waitFor(page, (s) => s.phase === 'results' && s.boothT - s.phaseAt >= 11_800, 13_000, 5);
  let taps = 0;
  for (;;) {
    await tap(taps % 2 ? 'L' : 'R');
    taps += 1;
    const s = await snap(page);
    if (taps >= 40 || (s.phase === 'playing' && s.fieldT > 400)) break;
  }
  const after = await snap(page);
  const starts = after.transitions.filter((t) => t.wall > res.transitions.at(-1).wall && t.to === 'playing').length;
  check('rapid taps across the Results reset start exactly one clean run', after.phase === 'playing' && starts === 1 && after.outcomes.every((o) => o === null) && after.score === 0 && after.storeWrites === writes, `${taps} taps from 11.8 s into Results until 0.4 s into the new run: starts ${starts}, phase ${after.phase}, score ${after.score}, writes ${after.storeWrites}`);
  check('touch: zero console errors and page errors', bag.consoleErrors.length + bag.pageErrors.length === 0, [...bag.consoleErrors, ...bag.pageErrors].join(' | '));
  check('touch: zero non-loopback network requests', bag.external.length === 0, `${bag.requests} requests`);
  await browser.close();
}

async function endurance(url, seed, cycles, speed) {
  const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(INSTRUMENT);
  const page = await ctx.newPage();
  const bag = { consoleErrors: [], pageErrors: [], external: [], requests: 0 };
  guard(page, url, bag);
  const cdp = await ctx.newCDPSession(page);
  await page.goto(`${url}?seed=${seed}&speed=${speed}`);
  await waitFor(page, (s) => s.frames > 5, 5_000);
  const pauses = [10, cycles];
  const started = Date.now();
  await page.evaluate(AUTOPILOT, { hideEvery: 10, pauseAt: pauses, blocks: [{ name: 'first', from: 2, to: 11 }, { name: 'last', from: cycles - 9, to: cycles }] });
  const states = {};
  for (const at of pauses) {
    await page.waitForFunction((n) => window.__auto.paused && window.__auto.cycles === n, at, { timeout: Math.max(600_000, (cycles * 80_000) / speed * 2), polling: 250 });
    states[at] = await matchedState(page, cdp);
    console.log(`  matched state after reset ${at}: heap ${(states[at].usedHeap / 2 ** 20).toFixed(2)} MiB, ${JSON.stringify(states[at].counts)}`);
    if (at !== cycles) await page.evaluate(() => window.__auto.resume());
  }
  const auto = await page.evaluate(() => {
    const a = window.__auto;
    return { cycles: a.cycles, scores: a.scores, kinds: a.kinds, presses: a.presses, hides: a.hides, reasons: a.reasons };
  });
  const frames = await page.evaluate(() => window.__harness.frames.data);
  const elapsed = (Date.now() - started) / 1000;
  await browser.close();
  return { states, auto, frames, elapsed, bag };
}

async function reducedMotionProbe(url) {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto(url);
  const s = await waitFor(page, (x) => x.frames > 2, 5_000);
  await browser.close();
  return s.reducedMotion;
}

async function remountProbe(url, cycles = 12) {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 800, height: 600 } });
  await ctx.addInitScript(INSTRUMENT);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await page.goto(url);
  await waitFor(page, (s) => s.frames > 2, 5_000);
  let base = null;
  for (let i = 1; i <= cycles; i++) {
    await page.keyboard.press('Digit1');
    await sleep(120);
    await page.evaluate(SET_HIDDEN, true);
    await page.evaluate(SET_HIDDEN, false);
    await sleep(80);
    if (i === 2) base = await matchedState(page, cdp);
  }
  const last = await matchedState(page, cdp);
  await browser.close();
  return leakProblems(base, last);
}

async function mutationControl() {
  const srcHash = treeHash(join(ROOT, 'src'));
  const tmpRoot = join(ROOT, '.verify-tmp');
  const mutants = [
    { name: 'missing-listener-cleanup', line: "      window.removeEventListener('keydown', onKey);\n" },
    { name: 'missing-frame-cancel', line: '      cancelAnimationFrame(raf);\n' },
  ];
  const outcome = [];
  try {
    for (const m of mutants) {
      const dir = join(tmpRoot, m.name);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      for (const f of ['index.html', 'vite.config.ts', 'src']) cpSync(join(ROOT, f), join(dir, f), { recursive: true });
      const host = join(dir, 'src/ui/host.ts');
      const text = readFileSync(host, 'utf8');
      if (!text.includes(m.line)) throw new Error(`mutation anchor missing for ${m.name}`);
      writeFileSync(host, text.replace(m.line, ''));
      execFileSync(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', dir, '--logLevel', 'error'], { cwd: ROOT });
      const server = await startServer(relative(ROOT, join(dir, 'dist')));
      const problems = await remountProbe(server.url);
      await server.stop();
      outcome.push({ name: m.name, problems });
    }
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
  return { outcome, sourceUnchanged: treeHash(join(ROOT, 'src')) === srcHash, cleaned: !existsSync(tmpRoot) };
}

const seed = pickSeed();
results.metrics.seed = seed;
const shipped = dirSize(join(ROOT, 'dist')) + statSync(join(ROOT, 'serve.mjs')).size;
results.metrics.shippedBytes = shipped;
check('shipped kiosk folder (dist/ + serve.mjs) under 20 MB', shipped < 20 * 1024 * 1024, `${(shipped / 1024).toFixed(1)} KiB`);
const freeStart = freeGiB();
results.metrics.freeGiBStart = +freeStart.toFixed(2);

const server = await startServer();
console.log(`serving ${server.url}`);
try {
  if (!has('skip-realtime')) {
    console.log('\n— real-time desktop (1440×900, trusted keyboard) —');
    await desktopRealtime(server.url, seed);
    console.log('\n— real-time touch (390×844, trusted touch) —');
    await mobileRealtime(server.url, seed);
  }

  check('prefers-reduced-motion is honored', (await reducedMotionProbe(server.url)) === true);

  console.log(`\n— accelerated lifecycle: ${CYCLES} cycles at ${SPEED}× —`);
  const e = await endurance(server.url, seed, CYCLES, SPEED);
  const a = e.states[10];
  const b = e.states[CYCLES];
  const problems = leakProblems(a, b);
  results.metrics.endurance = {
    speed: SPEED,
    cycles: e.auto.cycles,
    wallSeconds: +e.elapsed.toFixed(1),
    scoredRuns: e.auto.scores.length,
    scores: e.auto.scores,
    outcomes: e.auto.kinds,
    presses: e.auto.presses,
    visibilityRemounts: e.auto.hides,
    resetReasons: e.auto.reasons,
    heapMiB: { reset10: +(a.usedHeap / 2 ** 20).toFixed(3), [`reset${CYCLES}`]: +(b.usedHeap / 2 ** 20).toFixed(3), delta: +((b.usedHeap - a.usedHeap) / 2 ** 20).toFixed(3) },
    counts: { reset10: a.counts, [`reset${CYCLES}`]: b.counts },
    liveVoices: b.liveVoices,
    staleParticles: b.staleParticles,
    framesFirst10: frameStats(e.frames.first ?? []),
    framesLast10: frameStats(e.frames.last ?? []),
  };
  const ff = results.metrics.endurance.framesFirst10;
  const fl = results.metrics.endurance.framesLast10;
  check(`${CYCLES} accelerated cycles complete with scored runs, idle resets and remounts`, e.auto.cycles === CYCLES && e.auto.scores.length > 0 && (e.auto.reasons['results-timeout'] ?? 0) > 0, `${e.auto.scores.length} scored runs, resets ${JSON.stringify(e.auto.reasons)}`);
  check(`matched-state reset 10 vs reset ${CYCLES}: no leak (heap ≤ 2 MiB, listeners/timers/frames flat, no voices or stale particles)`, problems.length === 0, problems.join('; ') || `heap Δ ${results.metrics.endurance.heapMiB.delta} MiB`);
  check('accelerated frames: p95 ≤ 20 ms and ≤ 1% > 33.3 ms in first and last ten', ff.p95 <= 20 && fl.p95 <= 20 && ff.over33 <= 1 && fl.over33 <= 1, `first p95 ${ff.p95} ms / ${ff.over33}%, last p95 ${fl.p95} ms / ${fl.over33}%`);
  check('accelerated frames: first-to-last p95 drift ≤ 2 ms', Math.abs(fl.p95 - ff.p95) <= 2, `${(fl.p95 - ff.p95).toFixed(2)} ms`);
  check('accelerated run: zero console errors, page errors and external requests', e.bag.consoleErrors.length + e.bag.pageErrors.length + e.bag.external.length === 0, [...e.bag.consoleErrors, ...e.bag.pageErrors, ...e.bag.external].join(' | '));
} finally {
  const stopped = await server.stop();
  check('serve.mjs stops cleanly on SIGTERM', stopped.code === 0, JSON.stringify(stopped));
}

if (!has('skip-mutation')) {
  console.log('\n— leak-detector controls —');
  const realServer = await startServer();
  const clean = await remountProbe(realServer.url);
  await realServer.stop();
  check('leak detector passes the shipped build over 12 remounts', clean.length === 0, clean.join('; '));
  const m = await mutationControl();
  for (const o of m.outcome) check(`control "${o.name}" is caught by the leak detector`, o.problems.length > 0, o.problems.join('; '));
  check('controls reverted: source tree unchanged and temp builds removed', m.sourceUnchanged && m.cleaned);
  results.metrics.controls = m.outcome;
}

results.metrics.freeGiBEnd = +freeGiB().toFixed(2);
check('disk stays at or above 28 GiB free', Math.min(freeStart, results.metrics.freeGiBEnd) >= 28, `${results.metrics.freeGiBStart} → ${results.metrics.freeGiBEnd} GiB`);
results.finishedAt = new Date().toISOString();
writeFileSync(join(OUT, 'verify-results.json'), JSON.stringify(results, null, 2) + '\n');
const failed = results.checks.filter((c) => !c.pass);
console.log(`\n${results.checks.length - failed.length}/${results.checks.length} checks passed`);
process.exit(failed.length ? 1 : 0);
