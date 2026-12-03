import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { previewOkx } from '../src/okx-eu/preview.js';
import { OKX_FIXTURE } from './fixtures/synthetic/okx-eu.js';

describe('previewOkx', () => {
  it('maps a sync folder and writes a counts-only summary', () => {
    const dir = mkdtempSync(join(tmpdir(), 'finoryt-okx-'));
    for (const [name, rows] of Object.entries(OKX_FIXTURE)) writeFileSync(join(dir, `${name}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    const { summary, summaryPath } = previewOkx(dir);
    expect(summary.eventsByType).toMatchObject({ 'TRADE/SPOT': 4, 'TRADE/CONVERT': 2, 'TRANSFER_IN/NETWORK': 1, 'TRANSFER_OUT/NETWORK': 1 });
    expect(summary.classifications['VC_SELL (AUTO)']).toBe(2);
    expect(summary.unknownAssets).toEqual({ USDT: 1 }); // USDC is a virtual currency since #7
    expect(existsSync(join(dir, 'mapped-events.jsonl'))).toBe(true);
    const text = readFileSync(summaryPath, 'utf8');
    for (const value of ['950.005', '95000.5', '0.0015', 'b-fill-1', 'bc1-own-wallet', '2026-03']) expect(text).not.toContain(value);
  });
});
