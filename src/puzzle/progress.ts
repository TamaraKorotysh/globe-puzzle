import type { Difficulty, RegionId } from './regions';

const KEY = 'globe-puzzle-progress-v1';

export interface Progress {
  /** Best clear, milliseconds, keyed `${region}:${difficulty}`. */
  best: Record<string, number>;
}

const empty = (): Progress => ({ best: {} });

export function loadProgress(): Progress {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return empty();
    const p = JSON.parse(raw) as Progress;
    if (!p || typeof p.best !== 'object' || p.best == null) return empty();
    return p;
  } catch {
    return empty();
  }
}

function save(p: Progress) {
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* private mode */ }
}

export function bestTime(p: Progress, region: RegionId, difficulty: Difficulty) {
  const ms = p.best[`${region}:${difficulty}`];
  return typeof ms === 'number' ? ms : null;
}

/** Remember a finished round if it is faster than the stored one. Returns the best time. */
export function recordClear(region: RegionId, difficulty: Difficulty, ms: number) {
  const p = loadProgress();
  const k = `${region}:${difficulty}`;
  const prev = p.best[k];
  if (prev == null || ms < prev) p.best[k] = Math.round(ms);
  save(p);
  return p;
}

export function formatTime(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
