/** Round axis values that cover the whole range, about `count` steps. For pixels and axis labels only. */
export function axisTicks(low: number, high: number, count = 4): number[] {
  const range = high - low || Math.abs(high) || 1;
  const power = 10 ** Math.floor(Math.log10(range / count));
  const step = [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n * count >= range) ?? 10 * power;
  const first = Math.floor(low / step);
  const last = Math.max(Math.ceil(high / step), first + 1);
  return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step);
}

/** Index of the position nearest to `x`. */
export function nearest(positions: readonly number[], x: number): number {
  return positions.reduce((best, p, i) => (Math.abs(p - x) < Math.abs(positions[best]! - x) ? i : best), 0);
}
