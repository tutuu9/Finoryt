/**
 * Maps a downloaded OKX sync folder and summarises the result with counts only (no amounts, ids or dates),
 * so the summary can be shared to validate the mapping on a real account.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AssetQualifier, classifyEvent } from '@finoryt/ledger';
import { mapOkxEu, OKX_MAPPER_VERSION, type OkxDatasets } from './map.js';

const DATASETS: (keyof OkxDatasets)[] = ['spot-fills', 'convert-history', 'deposits', 'withdrawals', 'funding-bills', 'trading-bills'];

function readJsonl(path: string): Record<string, unknown>[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

export interface PreviewSummary {
  mapperVersion: string;
  rawRecords: Record<string, number>;
  eventsByType: Record<string, number>;
  classifications: Record<string, number>;
  reviewReasons: Record<string, number>;
  unknownAssets: Record<string, number>;
  skipped: Record<string, number>;
  issues: Record<string, number>;
}

const inc = (map: Record<string, number>, key: string): void => void (map[key] = (map[key] ?? 0) + 1);

export function previewOkx(dir: string, accountId = 'okx-eu'): { summary: PreviewSummary; summaryPath: string } {
  const datasets: OkxDatasets = {};
  for (const name of DATASETS) datasets[name] = readJsonl(join(dir, `${name}.jsonl`));
  const result = mapOkxEu(accountId, datasets);
  const assets = new AssetQualifier();

  const summary: PreviewSummary = {
    mapperVersion: OKX_MAPPER_VERSION,
    rawRecords: Object.fromEntries(DATASETS.map((d) => [d, datasets[d]?.length ?? 0])),
    eventsByType: {},
    classifications: {},
    reviewReasons: {},
    unknownAssets: {},
    skipped: result.skipped,
    issues: {},
  };

  const events: string[] = [];
  for (const event of result.events) {
    const c = classifyEvent(event, { assets });
    inc(summary.eventsByType, `${event.type}${event.channel ? `/${event.channel}` : ''}`);
    inc(summary.classifications, `${c.kind} (${c.reviewStatus})`);
    if (c.reviewStatus === 'NEEDS_REVIEW') for (const reason of c.reasons) inc(summary.reviewReasons, `${c.ruleId}: ${reason}`);
    for (const leg of event.legs) if (assets.qualify(leg.asset) === 'UNKNOWN') inc(summary.unknownAssets, leg.asset);
    events.push(JSON.stringify({ event, classification: c }));
  }
  for (const issue of result.issues) inc(summary.issues, `${issue.dataset}: ${issue.message}`);

  // Full mapped events stay in the private folder next to the raw data.
  writeFileSync(join(dir, 'mapped-events.jsonl'), events.join('\n') + (events.length ? '\n' : ''));
  const summaryPath = join(dir, 'preview-summary.json');
  writeFileSync(summaryPath, JSON.stringify({ note: 'Counts only; safe to share.', ...summary }, null, 2));
  return { summary, summaryPath };
}
