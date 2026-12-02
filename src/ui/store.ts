import type { KioskBest, ScoreStore } from '../core/booth.ts';

const KEY = 'lockrail.kiosk-best.v1';

export interface KioskStore extends ScoreStore {
  writes: number;
}

export function kioskStore(storage: Storage): KioskStore {
  return {
    writes: 0,
    read(): KioskBest {
      const raw = storage.getItem(KEY);
      if (!raw) return { score: 0, streak: 0 };
      const parsed = JSON.parse(raw) as Partial<KioskBest>;
      return { score: Number(parsed.score) || 0, streak: Number(parsed.streak) || 0 };
    },
    write(best: KioskBest): void {
      this.writes += 1;
      storage.setItem(KEY, JSON.stringify(best));
    },
  };
}
