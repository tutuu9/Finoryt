import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertOutsideRepo, shapeOf, summarizeRecords } from '../src/core/output.js';
import { parseUtcDate, windows } from '../src/core/time.js';

describe('assertOutsideRepo', () => {
  const repo = mkdtempSync(join(tmpdir(), 'repo-'));
  it('refuses paths inside the repository', () => {
    expect(() => assertOutsideRepo(repo, repo)).toThrow(/inside the repository/);
    expect(() => assertOutsideRepo(join(repo, 'private'), repo)).toThrow(/inside the repository/);
  });
  it('allows sibling folders', () => {
    expect(assertOutsideRepo(join(repo, '..', 'Finoryt-private'), repo)).toContain('Finoryt-private');
  });
});

describe('shapeOf', () => {
  it.each([
    ['', 'empty'], ['1767600000000', 'ms-timestamp'], ['1767600000', 's-timestamp'], ['-0.0012', 'decimal-string'],
    ['42', 'int-string'], ['buy', 'string'], [true, 'bool'], [null, 'null'],
  ] as const)('%s → %s', (value, shape) => expect(shapeOf(value)).toBe(shape));
});

describe('summarizeRecords', () => {
  it('counts enum values but never stores amounts, ids or addresses', () => {
    const summary = summarizeRecords([
      { side: 'buy', fillSz: '0.5', txId: '0xabc123', to: 'bc1qsecretaddress', ts: '1767600000000' },
      { side: 'sell', fillSz: '1.25', txId: '0xdef456', to: 'bc1qother', ts: '1767600001000' },
    ]);
    const text = JSON.stringify(summary);
    expect(summary.records).toBe(2);
    expect(summary.fields.side?.values).toEqual({ buy: 1, sell: 1 });
    expect(summary.fields.fillSz?.maxDecimals).toBe(2);
    for (const secret of ['0.5', '1.25', '0xabc123', 'bc1qsecretaddress', '1767600000000']) expect(text).not.toContain(secret);
  });
});

describe('windows', () => {
  it('splits a range into ≤ N-day windows with an exclusive end', () => {
    const from = parseUtcDate('2026-01-01');
    const to = parseUtcDate('2026-04-01');
    const result = windows(from, to, 60);
    expect(result).toHaveLength(2);
    expect(result[0]?.end).toBe(result[1]?.start);
    expect(result[1]?.end).toBe(to);
  });
});
