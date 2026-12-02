export const RUN_MS = 60_000;
export const IDLE_MS = 12_000;
export const RESULTS_INPUT_GUARD_MS = 600;
export const RIPPLE_MS = 400;
export const WINDOW_FLOOR_MS = 700;
export const OPENING_WINDOW_MS = 1_400;
export const OPENING_COMMITS = 3;
export const FIRST_STOP_BY_MS = 5_000;
export const MIN_BREATH_MS = 400;
export const DECOY_CLEAR_BEFORE_LOCK_MS = 150;
export const SPARE_UNLOCK_BEAT = 3;
export const MIN_BEATS = 12;
export const RUN_END_MARGIN_MS = 600;

export const POINTS_STOP = 100;
export const POINTS_STREAK_STEP = 25;
export const STREAK_CAP = 5;
export const POINTS_SPARE = 40;

export function stopPoints(streakAfterStop: number): number {
  return POINTS_STOP + POINTS_STREAK_STEP * (Math.min(streakAfterStop, STREAK_CAP) - 1);
}
