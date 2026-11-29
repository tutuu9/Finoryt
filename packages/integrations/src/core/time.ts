export const DAY_MS = 86_400_000;

/** Parses YYYY-MM-DD as 00:00 UTC. */
export function parseUtcDate(text: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error(`Expected YYYY-MM-DD, got "${text}"`);
  const ms = Date.parse(`${text}T00:00:00Z`);
  if (Number.isNaN(ms)) throw new Error(`Invalid date "${text}"`);
  return ms;
}

export function startOfUtcDay(ms: number): number {
  return Math.floor(ms / DAY_MS) * DAY_MS;
}

export interface Window {
  start: number;
  /** Exclusive. */
  end: number;
}

/** Consecutive [start, end) windows of at most `maxDays` days covering [from, to). */
export function windows(from: number, to: number, maxDays: number): Window[] {
  const result: Window[] = [];
  for (let start = from; start < to; start += maxDays * DAY_MS) {
    result.push({ start, end: Math.min(start + maxDays * DAY_MS, to) });
  }
  return result;
}

export function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}
