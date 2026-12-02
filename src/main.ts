import './style.css';
import { mountBooth, type Mount } from './ui/host.ts';
import { kioskStore } from './ui/store.ts';

declare global {
  interface Window {
    __lockrail: { snapshot(): Record<string, unknown> | null; mounts: number };
  }
}

const canvas = document.querySelector<HTMLCanvasElement>('#stage')!;
const params = new URLSearchParams(location.search);
const speed = Math.min(60, Math.max(1, Number(params.get('speed')) || 1));
const seedParam = params.get('seed');
const seed = seedParam !== null && /^\d+$/.test(seedParam) ? Number(seedParam) >>> 0 : null;
const store = kioskStore(window.localStorage);
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
const options = { speed, seed, store, motion };

let mount: Mount | null = mountBooth(canvas, options);
let mounts = 1;

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    mount?.dispose();
    mount = null;
  } else if (!mount) {
    mount = mountBooth(canvas, options);
    mounts += 1;
  }
});

window.__lockrail = {
  snapshot: () => mount?.snapshot() ?? null,
  get mounts() {
    return mounts;
  },
};
